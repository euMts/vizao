export type ControlMode = "move" | "resize" | "rotate" | "connect" | "reconnect" | "route";

export type ControlSession = {
  mode: ControlMode;
  cancel: () => void;
};

export type ControlLifecycle = {
  begin: (session: ControlSession) => boolean;
  end: () => void;
};
