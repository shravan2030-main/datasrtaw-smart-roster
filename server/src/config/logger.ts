import pino from 'pino';

export function createLogger(nodeEnv: string) {
  return pino({
    level: nodeEnv === 'test' ? 'silent' : nodeEnv === 'production' ? 'info' : 'debug',
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        'res.headers["set-cookie"]',
        '*.password',
        '*.newPassword',
        '*.passwordHash',
        '*.refreshToken',
        '*.accessToken',
        '*.secret',
        '*.jwtSecret',
        '*.JWT_ACCESS_SECRET',
        '*.JWT_REFRESH_SECRET',
      ],
      censor: '[REDACTED]',
    },
  });
}
