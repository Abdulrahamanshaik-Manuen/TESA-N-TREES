const jwtConfig = {
    secret: process.env.JWT_SECRET || 'fallback-secret-change-in-production',
    expiresIn: process.env.JWT_EXPIRE || '30d',
    algorithm: 'HS256' // Explicitly set algorithm for security
};

export default jwtConfig;


