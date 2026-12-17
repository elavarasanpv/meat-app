import { createAudioPlayer, type AudioPlayer } from "expo-audio";

/**
 * Web app version of sounds.ts. iPhone Safari only lets a sound play by itself
 * (the rider reached the door) if that same sound was started once from a tap.
 * So both players are made up front and, on the first tap anywhere, played
 * silently for an instant; after that they can ring whenever needed.
 * The iPhone's silent switch still mutes them, as it does for any web page.
 */
const PLACED = require("../../assets/sounds/thanjozmart_placed.wav");
const ARRIVED = require("../../assets/sounds/thanjozmart_arrived.wav");

const players: Record<"placed" | "arrived", AudioPlayer | null> = { placed: null, arrived: null };

function player(kind: "placed" | "arrived") {
  players[kind] ??= createAudioPlayer(kind === "placed" ? PLACED : ARRIVED);
  return players[kind]!;
}

function unlock() {
  window.removeEventListener("touchend", unlock, true);
  window.removeEventListener("click", unlock, true);
  for (const kind of ["placed", "arrived"] as const) {
    try {
      const p = player(kind);
      p.muted = true;
      p.play();
      setTimeout(() => {
        p.pause();
        p.seekTo(0).catch(() => {});
        p.muted = false;
      }, 50);
    } catch {
      /* no audio */
    }
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("touchend", unlock, true);
  window.addEventListener("click", unlock, true);
}

function play(kind: "placed" | "arrived") {
  try {
    const p = player(kind);
    p.muted = false;
    p.seekTo(0).catch(() => {});
    p.play();
  } catch {
    /* no audio: the screen still shows it */
  }
}

export const playPlaced = () => play("placed");
export const playArrived = () => play("arrived");
