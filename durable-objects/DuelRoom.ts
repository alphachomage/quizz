/* global WebSocketPair, DurableObjectState, Env */
// durable-objects/DuelRoom.ts — Durable Object « room de duel en ligne » (V2).
//
// Rôles (docs/stockage-d1.md) :
// - KV ROOMS : config de la room + découverte (créée par POST /api/room, TTL 1 h).
// - CE Durable Object : état LIVE autoritaire du duel (machine à états dans
//   duel-engine.ts), WebSocket /api/duel/<roomId>, minuteurs par alarms.
// - D1 : historique (table duels, insérée au départ puis mise à jour à la fin)
//   + ELO des duels classés (api/elo.ts).
//
// Anti-triche (docs/securite.md) : le pseudo vient du token vérifié AVANT
// l'upgrade (header x-voltquiz-pseudo, jamais de la query string) ; les 2 clients
// proposent leur tirage, le serveur compare et diffuse le set retenu SANS la
// bonne réponse ; chaque réponse est vérifiée et scorée côté serveur, avec un
// temps mesuré par le serveur. Plafond de 64 Ko par message entrant.
//
// Hibernation : sockets acceptés via state.acceptWebSocket, pseudo stocké dans la
// pièce jointe du socket (serializeAttachment) — aucune Map en mémoire ne fait foi.
// L'état du moteur est persisté après chaque mutation et rechargé dans le
// constructeur via blockConcurrencyWhile. Le DO ne supporte qu'UNE alarm à la
// fois : une file de minuteurs est gérée en mémoire + persistée, et l'alarm est
// réarmée sur l'échéance la plus proche après chaque mutation.

import { appliquerEloDuel } from '../api/elo.js';
import type { ResultatElo } from '../api/elo.js';
import { normalizePseudo } from '../api/pseudo.js';
import { DuelEngine } from './duel-engine.js';
import { PAUSE_ENTRE_QUESTIONS_MS, TAILLE_MESSAGE_MAX, INITIALISATION_MS, configDuelParDefaut } from './duel-types.js';
import type { ConfigDuel, EtatDuel, QuestionDuel, ResultatDuel } from './duel-types.js';

// Minuteur applicatif (file gérée par le DO, une seule alarm runtime).
interface Minuteur {
  id: string; // 'question:<index>' | 'pause:<index>' | 'reconnexion:<pseudo>' | 'initialisation'
  but: 'question' | 'pause' | 'reconnexion' | 'initialisation';
  index?: number;
  pseudo?: string;
  a: number; // timestamp d'expiration
}

interface Attachment {
  pseudo: string; // normalisé
  affiche: string;
}

interface MessageClient {
  type?: string;
  questions?: QuestionDuel[];
  corpusVersion?: string;
  index?: number;
  choix?: number;
}

export class DuelRoom {
  state: DurableObjectState;
  env: Env;
  moteur: DuelEngine | null = null;
  roomId = '';
  minuteurs: Minuteur[] = [];
  private pret: Promise<void>;

  constructor(state: DurableObjectState, env: Env) {
    this.state = state;
    this.env = env;
    this.pret = state.blockConcurrencyWhile(async () => {
      try {
        this.roomId = state.id.name || '';
        const brut = await state.storage.get<EtatDuel>('etat');
        if (brut) this.moteur = DuelEngine.depuisJSON(brut);
        this.minuteurs = (await state.storage.get<Minuteur[]>('minuteurs')) || [];
      } catch {
        // État illisible : on repart d'une room vide plutôt que de bloquer.
        this.moteur = null;
        this.minuteurs = [];
      }
    });
  }

  // --- HTTP / WebSocket ---------------------------------------------------------

  async fetch(request: Request): Promise<Response> {
    await this.pret;
    this.roomId = request.headers.get('x-voltquiz-room') || this.roomId || this.state.id.name || '';
    const pseudoAffiche = request.headers.get('x-voltquiz-pseudo') || '';
    if (request.headers.get('Upgrade') === 'websocket') {
      if (!pseudoAffiche) return this.reponseJson({ ok: false, error: 'Session requise.' }, 401);
      return this.accepterSocket(pseudoAffiche);
    }
    if (request.method === 'GET') {
      if (!pseudoAffiche) return this.reponseJson({ ok: false, error: 'Session requise.' }, 401);
      return this.etatHttp();
    }
    return this.reponseJson({ ok: false, error: 'Méthode non supportée.' }, 405);
  }

  private reponseJson(data: unknown, status = 200): Response {
    return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
  }

  private async accepterSocket(pseudoAffiche: string): Promise<Response> {
    const pseudo = normalizePseudo(pseudoAffiche);
    if (!pseudo) return this.reponseJson({ ok: false, error: 'Pseudo invalide.' }, 400);
    // 1re connexion : crée le moteur depuis la config de la room KV. Le test +
    // la création doivent être ATOMIQUES face à 2 upgrades simultanés (sinon les
    // 2 fetch créent chacun un moteur et l'un écrase l'enregistrement de l'autre) :
    // blockConcurrencyWhile exclut tout autre event pendant la section critique.
    if (!this.moteur) {
      let introuvable = false;
      await this.state.blockConcurrencyWhile(async () => {
        if (this.moteur) return; // créé entre-temps par un autre upgrade
        const brut = this.roomId && this.env.ROOMS ? await this.env.ROOMS.get(`room:${this.roomId}`) : null;
        if (!brut) {
          introuvable = true;
          return;
        }
        let config = configDuelParDefaut();
        try {
          const room = JSON.parse(brut) as { config?: ConfigDuel };
          if (room.config) config = room.config;
        } catch {
          // Config illisible : défaut (aléatoire, amical).
        }
        this.moteur = new DuelEngine(config, crypto.randomUUID());
      });
      if (introuvable) return this.reponseJson({ ok: false, error: 'Room inconnue ou expirée.' }, 404);
    }
    const moteur = this.moteur!;
    const existant = moteur.etat.joueurs.some((j) => j.pseudo === pseudo);
    if (existant) {
      const r = moteur.reconnecter(pseudo);
      if (!r.ok) return this.reponseJson({ ok: false, error: r.erreur }, 409);
      this.annulerMinuteur(`reconnexion:${pseudo}`);
    } else {
      const r = moteur.ajouterJoueur(pseudo, pseudoAffiche);
      if (!r.ok) return this.reponseJson({ ok: false, error: r.erreur }, 409);
    }
    const paire = new WebSocketPair();
    const [client, server] = Object.values(paire);
    this.state.acceptWebSocket(server);
    const attachment: Attachment = { pseudo, affiche: pseudoAffiche };
    server.serializeAttachment(attachment);
    await this.sauvegarder();
    // AUCUN envoi ici : un message parti pendant le handshake (avant que le 101
    // ne soit retourné) peut être perdu. Le client envoie 'sync' à l'ouverture ;
    // c'est la réponse à 'sync' (surSync) qui porte bienvenue/presence/initialisation.
    return new Response(null, { status: 101, webSocket: client });
  }

  /**
   * Réponse au 'sync' du client (envoyé dès l'ouverture du socket) : état complet
   * + presence + initialisation si le tirage est en attente. Envoyé APRES le
   * handshake, donc sans risque de perte. 'initialisation' est diffusé à tous :
   * l'autre joueur a pu manquer la diffusion de jointure, et un client qui la
   * reçoit en double doit simplement ignorer (il n'envoie 'pret' qu'une fois).
   */
  private surSync(ws: WebSocket, att: Attachment): void {
    const moteur = this.moteur!;
    this.envoyer(ws, this.messageBienvenue(att.pseudo));
    this.diffuser({ type: 'presence', joueurs: this.presence() });
    if (moteur.etat.statut === 'initialisation' && !moteur.etat.propositions[att.pseudo]) {
      this.diffuser({
        type: 'initialisation',
        seed: moteur.etat.seed,
        config: moteur.etat.config,
        maintenantServeur: Date.now(),
      });
      // Délai max pour recevoir les 2 tirages : sinon le joueur prêt gagne par
      // forfait (un joueur connecté mais idle ne bloque pas la room indéfiniment).
      if (!this.minuteurs.some((m) => m.id === 'initialisation')) {
        this.programmer({ id: 'initialisation', but: 'initialisation', a: Date.now() + INITIALISATION_MS });
        void this.sauvegarder();
      }
    }
  }

  private presence(): Record<string, unknown>[] {
    return (this.moteur?.etat.joueurs || []).map((j) => ({
      pseudo: j.pseudoAffiche,
      normalise: j.pseudo,
      connecte: j.connecte,
      score: j.score,
    }));
  }

  /** État complet renvoyé au socket qui vient de (re)joindre : resynchronisation. */
  private messageBienvenue(pseudo: string): Record<string, unknown> {
    const moteur = this.moteur!;
    const e = moteur.etat;
    const j = e.joueurs.find((x) => x.pseudo === pseudo);
    const avecQuestions = e.statut === 'en_cours' || e.statut === 'termine' || e.statut === 'annule';
    return {
      type: 'bienvenue',
      pseudo,
      roomId: this.roomId,
      statut: e.statut,
      config: e.config,
      seed: e.seed,
      joueurs: this.presence(),
      indexQuestion: e.indexQuestion,
      debutQuestionLe: e.debutQuestionLe,
      maintenantServeur: Date.now(),
      questions: avecQuestions && e.questions.length ? moteur.questionsPubliques() : undefined,
      scores: Object.fromEntries(e.joueurs.map((x) => [x.pseudo, x.score])),
      mesReponses: j ? j.reponses : [],
      resultat: e.statut === 'termine' || e.statut === 'annule' ? moteur.resultat() : undefined,
    };
  }

  /** GET HTTP : état public de la room (refresh, debug) — jamais les bonnes réponses. */
  private etatHttp(): Response {
    const e = this.moteur?.etat;
    return this.reponseJson({
      ok: true,
      roomId: this.roomId,
      statut: e ? e.statut : 'inexistant',
      config: e ? e.config : null,
      joueurs: this.presence(),
      indexQuestion: e ? e.indexQuestion : -1,
      scores: e ? Object.fromEntries(e.joueurs.map((j) => [j.pseudo, j.score])) : {},
    });
  }

  // --- Messages WebSocket entrants ------------------------------------------------

  async webSocketMessage(ws: WebSocket, message: string): Promise<void> {
    await this.pret;
    if (!this.moteur) return;
    if (typeof message !== 'string' || message.length > TAILLE_MESSAGE_MAX) return;
    const att = ws.deserializeAttachment() as Attachment | null;
    if (!att || !att.pseudo) return;
    let data: MessageClient;
    try {
      data = JSON.parse(message) as MessageClient;
    } catch {
      return; // JSON invalide : ignoré
    }
    const maintenant = Date.now();
    if (data.type === 'ping') {
      this.envoyer(ws, { type: 'pong', maintenantServeur: maintenant });
      return;
    }
    if (data.type === 'sync') {
      this.surSync(ws, att);
      return;
    }
    if (data.type === 'pret') return this.surPret(ws, att, data, maintenant);
    if (data.type === 'reponse') return this.surReponse(ws, att, data, maintenant);
    if (data.type === 'abandon') return this.surAbandon(att, maintenant);
  }

  private async surPret(
    ws: WebSocket,
    att: Attachment,
    data: MessageClient,
    maintenant: number
  ): Promise<void> {
    const r = this.moteur!.recevoirQuestions(
      att.pseudo,
      Array.isArray(data.questions) ? data.questions : [],
      typeof data.corpusVersion === 'string' ? data.corpusVersion : '',
      maintenant
    );
    if (!r.ok) {
      this.envoyer(ws, { type: 'erreur', message: r.erreur });
      return;
    }
    if (r.annule) {
      this.annulerMinuteur('initialisation');
      await this.sauvegarder();
      const message =
        r.annule === 'corpus_different'
          ? 'Versions de l’app différentes : mettez tous les deux l’app à jour.'
          : 'Les tirages ne correspondent pas : duel annulé, recréez une room.';
      this.diffuser({ type: 'annule', raison: r.annule, message });
      return;
    }
    if (r.debut) {
      this.annulerMinuteur('initialisation');
      await this.inscrireDuelD1();
      this.diffuser({
        type: 'debut',
        questions: this.moteur!.questionsPubliques(),
        maintenantServeur: maintenant,
      });
      this.programmerQuestion(maintenant);
    }
    await this.sauvegarder();
  }

  private async surReponse(
    ws: WebSocket,
    att: Attachment,
    data: MessageClient,
    maintenant: number
  ): Promise<void> {
    const r = this.moteur!.repondre(att.pseudo, Number(data.index), data.choix, maintenant);
    if (!r.ok) {
      this.envoyer(ws, { type: 'erreur', message: r.erreur });
      return;
    }
    const index = this.moteur!.etat.indexQuestion;
    this.diffuser({
      type: 'progression',
      joueurs: this.moteur!.etat.joueurs.map((j) => ({
        pseudo: j.pseudo,
        aRepondu: j.reponses[index] !== undefined,
        score: j.score,
      })),
    });
    if (r.mancheTerminee) await this.cloreManche(maintenant);
    await this.sauvegarder();
  }

  private async surAbandon(att: Attachment, maintenant: number): Promise<void> {
    const r = this.moteur!.abandonner(att.pseudo, maintenant);
    if (r.forfait) await this.terminerEtDiffuser(maintenant);
    await this.sauvegarder();
    this.diffuser({ type: 'presence', joueurs: this.presence() });
  }

  /** Diffuse la question courante et programme son timeout (alarm). */
  private programmerQuestion(maintenant: number): void {
    const courante = this.moteur!.questionCourante();
    if (!courante) return;
    this.diffuser({
      type: 'question',
      index: courante.index,
      question: courante.question,
      debutLe: courante.debutLe,
      maintenantServeur: maintenant,
    });
    // Marge de 500 ms pour laisser arriver les réponses parties juste avant le timeout.
    this.programmer({
      id: `question:${courante.index}`,
      but: 'question',
      index: courante.index,
      a: maintenant + courante.question.duree * 1000 + 500,
    });
  }

  /** Manche terminée (2 réponses ou timeout) : diffuse le résultat puis pause. */
  private async cloreManche(maintenant: number): Promise<void> {
    const index = this.moteur!.etat.indexQuestion;
    this.annulerMinuteur(`question:${index}`);
    const manche = this.moteur!.resultatManche();
    this.diffuser({ type: 'manche', ...manche });
    // Pause de feedback, puis question suivante (ou fin du duel) via l'alarm.
    this.programmer({
      id: `pause:${index}`,
      but: 'pause',
      index,
      a: maintenant + PAUSE_ENTRE_QUESTIONS_MS,
    });
  }

  // --- Alarms (minuteurs) ---------------------------------------------------------

  async alarm(): Promise<void> {
    await this.pret;
    if (!this.moteur) return;
    const maintenant = Date.now();
    const dus = this.minuteurs.filter((m) => m.a <= maintenant);
    this.minuteurs = this.minuteurs.filter((m) => m.a > maintenant);
    for (const m of dus) {
      if (m.but === 'question' && m.index !== undefined) {
        if (this.moteur.etat.statut === 'en_cours' && this.moteur.etat.indexQuestion === m.index) {
          this.moteur.expirerQuestion();
          await this.cloreManche(maintenant);
        }
      } else if (m.but === 'pause') {
        const suite = this.moteur.questionSuivante(maintenant);
        if (suite.fin) await this.terminerEtDiffuser(maintenant);
        else this.programmerQuestion(maintenant);
      } else if (m.but === 'reconnexion' && m.pseudo) {
        if (this.moteur.expirerReconnexion(m.pseudo, maintenant)) {
          await this.terminerEtDiffuser(maintenant);
        }
      } else if (m.but === 'initialisation') {
        if (this.moteur.forfaitInitialisation(maintenant)) {
          await this.terminerEtDiffuser(maintenant);
        }
      }
    }
    await this.sauvegarder();
    this.diffuser({ type: 'presence', joueurs: this.presence() });
  }

  // --- Fermeture de socket ---------------------------------------------------------

  async webSocketClose(ws: WebSocket): Promise<void> {
    await this.pret;
    const att = ws.deserializeAttachment() as Attachment | null;
    if (!att || !this.moteur) return;
    const maintenant = Date.now();
    const r = this.moteur.deconnecter(att.pseudo, maintenant);
    if (r.effet === 'delai' && r.jusquA) {
      this.programmer({
        id: `reconnexion:${att.pseudo}`,
        but: 'reconnexion',
        pseudo: att.pseudo,
        a: r.jusquA,
      });
    }
    if (r.effet === 'forfait') await this.terminerEtDiffuser(maintenant);
    await this.sauvegarder();
    if (r.effet === 'delai') {
      this.diffuser({
        type: 'reconnexion',
        pseudo: att.affiche,
        jusquA: r.jusquA,
        joueurs: this.presence(),
      });
    }
    if (r.effet !== 'rien') this.diffuser({ type: 'presence', joueurs: this.presence() });
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    return this.webSocketClose(ws);
  }

  // --- Fin de duel : ELO + persistance D1 + diffusion --------------------------------

  private async terminerEtDiffuser(maintenant: number): Promise<void> {
    const moteur = this.moteur!;
    const resultat = moteur.resultat();
    let elo: ResultatElo | undefined;
    if (
      resultat &&
      moteur.etat.config.type === 'classe' &&
      moteur.etat.questions.length > 0 && // pas d'ELO si le duel n'a jamais démarré
      (resultat.raisonFin === 'score' || resultat.raisonFin === 'forfait')
    ) {
      const [a, b] = moteur.etat.joueurs;
      if (a && b) {
        try {
          elo = await appliquerEloDuel(this.env, a.pseudo, b.pseudo, resultat.vainqueur);
        } catch {
          // Base non migrée ou erreur transitoire : le duel se termine quand même,
          // le message 'fin' doit toujours partir.
        }
      }
    }
    await this.mettreAJourDuelD1(resultat, elo);
    this.minuteurs = []; // plus aucun minuteur après la fin
    this.diffuser({ type: 'fin', resultat, elo: elo ?? null, maintenantServeur: maintenant });
  }

  /** INSERT de la ligne duels au démarrage (statut 'en_cours'). Best-effort. */
  private async inscrireDuelD1(): Promise<void> {
    if (!this.env.DB || !this.moteur) return;
    const e = this.moteur.etat;
    const [a, b] = e.joueurs;
    if (!a || !b) return;
    try {
      await this.env.DB.prepare(
        'INSERT INTO duels (id, type, format, theme_id, niveau, seed, statut, joueur_a, joueur_b, score_a, score_b, cree_le) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)'
      )
        .bind(
          this.roomId,
          e.config.type,
          e.config.format,
          e.config.themeId,
          e.config.niveau,
          e.seed,
          'en_cours',
          a.pseudo,
          b.pseudo,
          e.creeLe
        )
        .run();
    } catch {
      // Best-effort : un échec d'écriture ne bloque jamais le duel en cours.
    }
  }

  /** UPDATE de la ligne duels à la fin (scores, vainqueur, détail, deltas ELO). */
  private async mettreAJourDuelD1(resultat: ResultatDuel | null, elo?: ResultatElo): Promise<void> {
    if (!this.env.DB || !resultat || !this.moteur) return;
    const e = this.moteur.etat;
    const [a, b] = e.joueurs;
    if (!a || !b) return;
    try {
      await this.env.DB.prepare(
        'UPDATE duels SET statut = ?, score_a = ?, score_b = ?, vainqueur = ?, detail = ?, elo_delta_a = ?, elo_delta_b = ?, termine_le = ? WHERE id = ?'
      )
        .bind(
          resultat.vainqueur ? 'termine' : 'abandonne',
          a.score,
          b.score,
          resultat.vainqueur,
          JSON.stringify(resultat.detail),
          elo?.deltaA ?? null,
          elo?.deltaB ?? null,
          e.termineLe,
          this.roomId
        )
        .run();
    } catch {
      // Best-effort : idem.
    }
  }

  // --- Persistance + diffusion --------------------------------------------------------

  /** Persiste l'état + la file de minuteurs, puis réarme l'alarm sur la plus proche. */
  private async sauvegarder(): Promise<void> {
    if (this.moteur) await this.state.storage.put('etat', this.moteur.etat);
    if (this.roomId) await this.state.storage.put('roomId', this.roomId);
    await this.state.storage.put('minuteurs', this.minuteurs);
    let prox: number | null = null;
    for (const m of this.minuteurs) {
      if (prox === null || m.a < prox) prox = m.a;
    }
    if (prox === null) await this.state.storage.deleteAlarm();
    else await this.state.storage.setAlarm(prox);
  }

  private programmer(m: Minuteur): void {
    this.annulerMinuteur(m.id);
    this.minuteurs.push(m);
  }

  private annulerMinuteur(id: string): void {
    this.minuteurs = this.minuteurs.filter((m) => m.id !== id);
  }

  private diffuser(message: Record<string, unknown>): void {
    const texte = JSON.stringify(message);
    for (const ws of this.state.getWebSockets()) {
      try {
        ws.send(texte);
      } catch {
        /* socket fermé : ignoré */
      }
    }
  }

  private envoyer(ws: WebSocket, message: Record<string, unknown>): void {
    try {
      ws.send(JSON.stringify(message));
    } catch {
      /* socket fermé : ignoré */
    }
  }
}
