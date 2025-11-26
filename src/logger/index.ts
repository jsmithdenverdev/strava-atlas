export type Logger = {
  info: (msg: string, ctx?: Record<string, unknown>) => void;
  warn: (msg: string, ctx?: Record<string, unknown>) => void;
  error: (msg: string, ctx?: Record<string, unknown>) => void;
};

export const logger = (): Logger => {
  const log = (level: string, msg: string, ctx?: Record<string, unknown>) =>
    console.log(JSON.stringify({ level, message: msg, timestamp: new Date().toISOString(), ...ctx }));

  return {
    info: (msg, ctx) => log('info', msg, ctx),
    warn: (msg, ctx) => log('warn', msg, ctx),
    error: (msg, ctx) => log('error', msg, ctx),
  };
};
