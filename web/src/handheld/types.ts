export type GamepadButton =
  | 'A'
  | 'B'
  | 'X'
  | 'Y'
  | 'LB'
  | 'RB'
  | 'LT'
  | 'RT'
  | 'VIEW'
  | 'MENU'
  | 'L3'
  | 'R3'
  | 'UP'
  | 'DOWN'
  | 'LEFT'
  | 'RIGHT';

export type GamepadEventPhase = 'press' | 'repeat' | 'long' | 'release';

export interface GamepadButtonEvent {
  button: GamepadButton;
  phase: GamepadEventPhase;
  /** Only set on 'release': true if the 'long' event already fired during this hold */
  wasLong?: boolean;
  /** Timestamp from performance.now() */
  timestamp: number;
}

export interface GamepadAxesState {
  lx: number;
  ly: number;
  rx: number;
  ry: number;
  lt: number;
  rt: number;
  connected: boolean;
}

export type GamepadHandler = (event: GamepadButtonEvent) => boolean | void;

export type InputMode = 'pointer' | 'gamepad';

export interface GamepadHintItem {
  key: string;
  label: string;
}

export type GamepadBrowseAction =
  | 'lb'
  | 'rb'
  | 'lt'
  | 'rt'
  | 'x'
  | 'y'
  | 'view'
  | 'menu'
  | 'l3'
  | 'r3';
