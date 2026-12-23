import './style.css';
import { decodePosition } from './engine/position-code';
import type { GameState, Move } from './engine/types';
import { ensureSignedIn, isConfigured } from './net/firebase';
import * as games from './net/games';
import { mountGame } from './ui/game-screen';
import { computerSource } from './ui/computer-source';
import { optionsWith } from './engine/variants';
import { practiceSource, viewFromDoc, type GameSource } from './ui/game-source';
import { header, renderLobby } from './ui/lobby-screen';
import { getName, promptName } from './ui/name-prompt';
import { mountSetup } from './ui/setup-screen';
import { parseRoute } from './ui/router';
import { showToast } from './ui/toast';

const root = document.querySelector<HTMLDivElement>('#app') as HTMLDivElement;
let cleanup: () => void = () => {};

function message(host: HTMLElement, title: string, body: string): void {
  host.innerHTML = `${header()}<main class="lobby"><section class="panel notice"><h2>${title}</h2><p>${body}</p>
    <a class="btn primary" href="#/">Back to the lobby</a></section></main>`;
}

function onlineSource(id: string, uid: string, onMissing: () => void): GameSource {
  let lastMoves: Move[] = [];
  return {
    mode: 'online',
    subscribe(cb) {
      return games.subscribeGame(id, (doc, moves) => {
        if (!doc) {
          onMissing();
          return;
        }
        lastMoves = moves;
        cb(viewFromDoc(doc, moves, uid));
      }, (e) => showToast(e.message, 'alert', 5000));
    },
    submit: (move, expected) => games.submitMove(id, expected, move),
    resign: (side) => games.resign(id, side),
    offerDraw: (side) => games.offerDraw(id, side),
    respondDraw: (accept) => games.respondDraw(id, accept),
    claimTimeout: () => games.claimTimeout(id),
    undo: () => games.undoLast(id, lastMoves),
    join: (side) => games.joinGame(id, side, getName() ?? 'Player'),
  };
}

/** The position a route starts from; a code that does not decode says why and falls back to the opening. */
function startFrom(code: string | undefined): GameState | undefined {
  if (code === undefined) {
    return undefined;
  }
  try {
    return decodePosition(code);
  } catch (e) {
    showToast(`That position code didn't load, so this is the opening. ${(e as Error).message}`, 'alert', 7000);
    return undefined;
  }
}

async function show(): Promise<void> {
  cleanup();
  cleanup = () => {};
  // A fresh host per screen so a screen's listeners never outlive it.
  const host = document.createElement('div');
  root.replaceChildren(host);
  const route = parseRoute(location.hash);

  if (route.name === 'practice') {
    cleanup = mountGame(host, practiceSource(startFrom(route.start)));
    return;
  }
  if (route.name === 'setup') {
    cleanup = mountSetup(host, startFrom(route.start) ?? null);
    return;
  }
  if (route.name === 'computer') {
    cleanup = mountGame(host, computerSource({ bot: route.bot, level: route.level, human: route.side, start: startFrom(route.start), variants: route.variants }));
    return;
  }
  // A lobby opened with a position (Continue online, the editor) offers it in its forms.
  let lobbyStart: string | undefined;
  if (route.name === 'lobby' && startFrom(route.start) !== undefined) {
    lobbyStart = route.start;
  }
  if (!isConfigured()) {
    cleanup = renderLobby(host, { configured: false, start: lobbyStart });
    return;
  }
  let name = getName() ?? (await promptName(host));
  let uid: string;
  try {
    uid = await ensureSignedIn();
  } catch (e) {
    message(host, "Couldn't connect to the game server",
      `Check that Anonymous sign-in is enabled for this Firebase project. (${(e as Error).message})`);
    return;
  }
  if (route.name === 'game') {
    cleanup = mountGame(host, onlineSource(route.id, uid, () => {
      cleanup();
      message(host, 'This game doesn\'t exist', 'It may have been cancelled before anyone joined.');
    }));
    return;
  }
  cleanup = renderLobby(host, {
    configured: true,
    start: lobbyStart,
    net: {
      uid,
      name,
      subscribeLobby: games.subscribeLobby,
      createGame: (a) => games.createGame({ name, seat: a.seat, options: optionsWith(a.chessColour, a.variants), clock: a.clock, start: a.startCode }),
      joinGame: (id, seat) => games.joinGame(id, seat, name),
      cancelGame: games.cancelGame,
      renameMe: () => {
        void promptName(host, name).then((n) => {
          name = n;
          void show();
        });
      },
    },
  });
}

window.addEventListener('hashchange', () => void show());
void show();
