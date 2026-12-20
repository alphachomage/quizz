/* global WebSocketPair, DurableObjectState, Env */
// durable-objects/Matchmaking.ts — Durable Object SINGLETON « file de matchmaking »
// (V2 phase 5, binding MATCHMAKING, idFromName('global')).
//
// Rôle : mettre en relation 2 joueurs connectés pour un duel CLASSÉ (ELO).
// - Le worker vérifie le token AVANT l'upgrade et pose les headers
//   x-voltquiz-pseudo + x-voltquiz-elo (ELO lu en base D1, jamais déclaré par
//   le client) — voir api/matchmaking.ts.
// - Ce DO tient la file d'attente (persistée dans son storage, sockets par
//   l'API hibernation avec le pseudo en pièce jointe — aucune Map en mémoire
//   ne fait foi), cherche les appariements avec la logique PURE de
//   matchmaking-engine.ts, crée la room KV de duel (config type 'classe',
//   aléatoire) via creerRoomKV, puis notifie les 2 joueurs ({type:'apparie'}).
//   Les clients rejoignent ensuite la room par le flux duel normal ; l'ELO est
//   appliqué en fin de duel par DuelRoom (api/elo.ts), déjà en place.
// - HANDSHAKE : comme pour DuelRoom, RIEN n'est envoyé pendant l'upgrade 101
//   (un message parti trop tôt peut être perdu). Le client envoie 'sync' à
//   l'ouverture ; seuls les candidats ayant synchronisé (pret=true) sont
//   appariables et notifiables. L'inscription elle-même n'envoie rien.
// - Une alarm périodique (10 s) réévalue la file : la range ELO s'élargit avec
//   le temps d'attente, et après 60 s le FIFO strict s'applique.
// - Sections critiques (inscription, appariement, retrait) sérialisées par
//   blockConcurrencyWhile : jamais de check-then-act avec await.

import { normalizePseudo } from '../api/pseudo.js';
import { creerRoomKV } from '../api/room.js';
import type { ConfigDuel } from './duel-types.js';
import { chercherAdversaire } from './matchmaking-engine.js';
import type { CandidatFile } from './matchmaking-engine.js';

const ALARM_TICK_MS = 10_000; // réévaluation périodique de la file
const TTL_ROOM_CLASSE_S = 3600; // room de duel classé : 1 h comme les rooms normales

interface Attachment {
  pseudo: string; // normalisé
  affiche: string;
}

export class Matchmaking {
  state: DurableObjectState;
  env: Env;
  file: CandidatFile[] = [];
  private pret: Promise<void>;

  constructor(state: DurableObjectState, env: Env) {
    this.state = state;
    this.env = env;
    this.pret = state.blockConcurrencyWhile(async () => {
      try {
        this.file = (await state.storage.get<CandidatFile[]>('file')) || [];
      } catch {
        this.file = [];
      }
    });
  }

  // --- HTTP / WebSocket ---------------------------------------------------------

  async fetch(request: Request): Promise<Response> {
    await this.pret;
    if (request.headers.get('Upgrade') !== 'websocket') {
      return Response.json(
        { ok: false, error: 'WebSocket requis pour le matchmaking.' },
        { status: 426, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    const pseudoAffiche = request.headers.get('x-voltquiz-pseudo') || '';
    const elo = Number(request.headers.get('x-voltquiz-elo'));
    const pseudo = normalizePseudo(pseudoAffiche);
    if (!pseudo || !Number.isFinite(elo)) {
      return Response.json(
        { ok: false, error: 'Session requise.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    return this.inscrire(pseudo, pseudoAffiche, elo);
  }

  private async inscrire(pseudo: string, affiche: string, elo: number): Promise<Response> {
    const paire = new WebSocketPair();
    const client = paire[0];
    const serveur = paire[1];
    this.state.acceptWebSocket(serveur);
    serveur.serializeAttachment({ pseudo, affiche } satisfies Attachment);
    // Inscription ATOMIQUE (2 upgrades simultanés ne doivent pas créer de
    // doublon). AUCUN envoi ici : le handshake 101 n'est pas terminé, un
    // message parti maintenant pourrait être perdu. Le client enverra 'sync'
    // à l'ouverture, ce qui déclenchera la 1re recherche d'adversaire.
    await this.state.blockConcurrencyWhile(async () => {
      // Double onglet : une seule entrée par pseudo (la plus récente gagne).
      this.file = this.file.filter((c) => c.pseudo !== pseudo);
      this.file.push({ pseudo, pseudoAffiche: affiche, elo, inscritLe: Date.now(), pret: false });
      await this.state.storage.put('file', this.file);
      await this.rearmerAlarm();
    });
    return new Response(null, { status: 101, webSocket: client });
  }

  // --- Messages des clients ------------------------------------------------------

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    await this.pret;
    const att = ws.deserializeAttachment() as Attachment | null;
    if (!att) return;
    let msg: { type?: string };
    try {
      msg = JSON.parse(String(message)) as { type?: string };
    } catch {
      return; // message illisible : ignoré
    }
    if (msg.type === 'ping') {
      try {
        ws.send(JSON.stringify({ type: 'pong', maintenantServeur: Date.now() }));
      } catch {
        /* socket déjà fermé */
      }
      return;
    }
    if (msg.type === 'sync') {
      // Handshake terminé côté client : le candidat devient appariable et on
      // lance la recherche. Les envois ont lieu APRÈS l'upgrade (ici), jamais
      // pendant (leçon DuelRoom : un message pendant le handshake est perdu).
      await this.state.blockConcurrencyWhile(async () => {
        const candidat = this.file.find((c) => c.pseudo === att.pseudo);
        if (candidat) candidat.pret = true;
        await this.state.storage.put('file', this.file);
        await this.essayerAppariements();
      });
      // Si le joueur a été apparié entre-temps, 'apparie' a déjà été envoyé :
      // on ne lui envoie pas 'inscrit'.
      if (this.file.some((c) => c.pseudo === att.pseudo)) {
        this.diffuserAA(att.pseudo, { type: 'inscrit', position: this.file.length });
      }
      return;
    }
    if (msg.type === 'annuler') {
      await this.state.blockConcurrencyWhile(async () => {
        this.file = this.file.filter((c) => c.pseudo !== att.pseudo);
        await this.state.storage.put('file', this.file);
        await this.rearmerAlarm();
      });
      try {
        ws.send(JSON.stringify({ type: 'annule' }));
        ws.close(1000, 'annule');
      } catch {
        /* socket déjà fermé */
      }
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    await this.pret;
    const att = ws.deserializeAttachment() as Attachment | null;
    if (!att) return;
    // Déconnexion = sortie de la file (un joueur parti ne doit pas être apparié).
    await this.state.blockConcurrencyWhile(async () => {
      this.file = this.file.filter((c) => c.pseudo !== att.pseudo);
      await this.state.storage.put('file', this.file);
      await this.rearmerAlarm();
    });
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    return this.webSocketClose(ws);
  }

  // --- Appariements ---------------------------------------------------------------

  /** Retire de la file les candidats dont le socket n'est plus actif
   *  (file persistée + hibernation : le socket fait foi, pas la mémoire). */
  private nettoyerFile(): void {
    const actifs = new Set(
      this.state.getWebSockets().map((ws) => {
        const att = ws.deserializeAttachment() as Attachment | null;
        return att?.pseudo || '';
      })
    );
    this.file = this.file.filter((c) => actifs.has(c.pseudo));
  }

  /** Boucle d'appariement : tant que des paires se forment, on continue
   *  (les plus anciens cherchent d'abord — équité). Seuls les candidats ayant
   *  synchronisé ('sync' reçu, handshake terminé) sont appariables. */
  private async essayerAppariements(): Promise<void> {
    this.nettoyerFile();
    let apparies = true;
    while (apparies) {
      apparies = false;
      const prets = this.file
        .filter((c) => c.pret)
        .sort((a, b) => a.inscritLe - b.inscritLe);
      for (const moi of prets) {
        const idx = chercherAdversaire(moi, prets, Date.now());
        if (idx >= 0) {
          await this.appairer(moi, prets[idx]);
          apparies = true;
          break; // file modifiée : on recommence depuis le début
        }
      }
    }
    await this.state.storage.put('file', this.file);
    await this.rearmerAlarm();
  }

  /** Crée la room de duel CLASSÉ et notifie les 2 joueurs. L'ELO sera appliqué
   *  en fin de duel par DuelRoom (type 'classe' dans la config de la room). */
  private async appairer(a: CandidatFile, b: CandidatFile): Promise<void> {
    const config: ConfigDuel = {
      type: 'classe',
      format: 'simultane',
      themeId: null,
      niveau: null,
      modeQuestions: 'aleatoire',
    };
    const roomId = await creerRoomKV(this.env, a.pseudoAffiche, config, TTL_ROOM_CLASSE_S);
    this.file = this.file.filter((c) => c.pseudo !== a.pseudo && c.pseudo !== b.pseudo);
    this.diffuserAA(a.pseudo, {
      type: 'apparie',
      roomId,
      adversaire: { pseudoAffiche: b.pseudoAffiche, elo: b.elo },
    });
    this.diffuserAA(b.pseudo, {
      type: 'apparie',
      roomId,
      adversaire: { pseudoAffiche: a.pseudoAffiche, elo: a.elo },
    });
  }

  private diffuserAA(pseudo: string, msg: unknown): void {
    for (const ws of this.state.getWebSockets()) {
      const att = ws.deserializeAttachment() as Attachment | null;
      if (att?.pseudo === pseudo) {
        try {
          ws.send(JSON.stringify(msg));
        } catch {
          /* socket déjà fermé : nettoyerFile le retirera */
        }
      }
    }
  }

  // --- Alarm périodique -----------------------------------------------------------

  private async rearmerAlarm(): Promise<void> {
    if (this.file.length > 0) {
      await this.state.storage.setAlarm(Date.now() + ALARM_TICK_MS);
    } else {
      await this.state.storage.deleteAlarm();
    }
  }

  async alarm(): Promise<void> {
    await this.pret;
    // La range ELO s'élargit avec le temps d'attente : on réévalue la file.
    await this.state.blockConcurrencyWhile(async () => {
      await this.essayerAppariements();
    });
  }
}
