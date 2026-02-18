import crypto from 'crypto';

export const hashToken = (token) =>
    crypto.createHash('sha256').update(String(token)).digest('hex');

export const addTokenSession = (entity, token, maxSessions = 10) => {
    if (!entity) return;

    const tokenHash = hashToken(token);
    entity.authTokens = Array.isArray(entity.authTokens) ? entity.authTokens : [];
    entity.authTokens = entity.authTokens.filter((s) => s.tokenHash !== tokenHash);
    entity.authTokens.push({
        tokenHash,
        createdAt: new Date(),
        lastUsedAt: new Date()
    });

    if (entity.authTokens.length > maxSessions) {
        entity.authTokens = entity.authTokens
            .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
            .slice(entity.authTokens.length - maxSessions);
    }
};

export const removeTokenSession = (entity, token) => {
    if (!entity || !Array.isArray(entity.authTokens)) return;
    const tokenHash = hashToken(token);
    entity.authTokens = entity.authTokens.filter((s) => s.tokenHash !== tokenHash);
};
