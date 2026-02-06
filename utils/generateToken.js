import jwt from 'jsonwebtoken';
import jwtConfig from '../config/jwt.js';

const generateToken = (payload, expiresIn = jwtConfig.expiresIn) => {
    return jwt.sign(payload, jwtConfig.secret, {
        expiresIn,
        algorithm: jwtConfig.algorithm
    });
};

const verifyToken = (token) => {
    try {
        return jwt.verify(token, jwtConfig.secret);
    } catch (error) {
        throw new Error('Invalid token');
    }
};

const decodeToken = (token) => {
    return jwt.decode(token);
};

export { generateToken, verifyToken, decodeToken };
export default generateToken;

