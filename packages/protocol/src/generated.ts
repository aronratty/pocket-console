/* Generated from schema.json. Run pnpm protocol:generate. */

export type WireMessage =
  | CreateConsole
  | JoinConsole
  | ReconnectController
  | ControllerInput
  | ConsoleCreated
  | ControllerJoined
  | RoomState
  | ControllerInputForwarded
  | ConsoleClosed
  | ErrorMessage;

export interface CreateConsole {
  type: "CREATE_CONSOLE";
}
export interface JoinConsole {
  type: "JOIN_CONSOLE";
  roomCode: string;
}
export interface ReconnectController {
  type: "RECONNECT_CONTROLLER";
  roomCode: string;
  reconnectToken: string;
}
export interface ControllerInput {
  type: "CONTROLLER_INPUT";
  sequence: number;
  leftStick: Stick;
  rightStick: Stick;
  /**
   * @maxItems 5
   */
  buttons: ("UTILITY" | "SHOOT" | "ZOOM" | "SUPER" | "DUAL")[];
}
export interface Stick {
  x: number;
  y: number;
}
export interface ConsoleCreated {
  type: "CONSOLE_CREATED";
  sessionId: string;
  roomCode: string;
  maxControllers: 4;
}
export interface ControllerJoined {
  type: "CONTROLLER_JOINED";
  controllerId: string;
  playerSlot: number;
  isPrimary: boolean;
  reconnectToken: string;
  roomCode: string;
  reconnected: boolean;
}
export interface RoomState {
  type: "ROOM_STATE";
  /**
   * @maxItems 4
   */
  controllers: ControllerInfo[];
}
export interface ControllerInfo {
  controllerId: string;
  playerSlot: number;
  isPrimary: boolean;
  connected: boolean;
}
export interface ControllerInputForwarded {
  type: "CONTROLLER_INPUT_FORWARDED";
  controllerId: string;
  sequence: number;
  leftStick: Stick;
  rightStick: Stick;
  /**
   * @maxItems 5
   */
  buttons: ("UTILITY" | "SHOOT" | "ZOOM" | "SUPER" | "DUAL")[];
}
export interface ConsoleClosed {
  type: "CONSOLE_CLOSED";
}
export interface ErrorMessage {
  type: "ERROR";
  code:
    | "BAD_MESSAGE"
    | "ROOM_NOT_FOUND"
    | "ROOM_FULL"
    | "INVALID_TOKEN"
    | "ALREADY_PAIRED"
    | "NOT_PAIRED"
    | "RATE_LIMITED"
    | "TOO_MANY_ATTEMPTS"
    | "INTERNAL_ERROR";
  message: string;
}
