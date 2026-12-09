export type Session = {
  /** Set when the platform created the session. */
  session_id?: string;
  serverUrl: string;
  token: string;
  room: string;
  agentName: string;
  expiresInSeconds: number;
  /** Part of the ceiling available only if the pupil asks to finish the exercise. */
  optionalSeconds?: number;
  engine?: boolean;
};
