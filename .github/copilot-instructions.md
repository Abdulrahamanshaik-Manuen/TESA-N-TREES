# Teas & Trees Backend - AI Coding Agent Instructions

## Architecture Overview

This is a **rider delivery management system** built with Node.js/Express and MongoDB. The core design separates concerns into layers:

- **Server** (`Server/server.js`): Express app with CORS, middleware setup, and route mounting
- **Controllers**: Business logic (registration, login, order management)
- **Models**: Mongoose schemas with validation (Rider, Order, Admin, etc.)
- **Routes**: API endpoint definitions with multer file upload handling
- **Middlewares**: JWT authentication and role-based access control
- **Config**: Database, JWT, and OTP configurations pulled from `.env`
- **Utils**: Token generation, OTP generation, helper functions

## Key Workflows

### Rider Registration & Verification Flow
1. Rider submits registration with required documents (selfie, Aadhar, PAN, license, RC book) via `POST /api/rider/register`
2. Documents stored as Buffers in MongoDB via multer memory storage
3. Rider account created with `verificationStatus: "pending"`
4. Admin reviews at `/adminDashboard` and approves/rejects
5. Only "approved" riders can login via `POST /api/rider/login`
6. All protected routes require `authenticateToken` → `authenticateRider` middleware chain

### Authentication Pattern
- Generate JWT token with `generateToken(rider._id)` from utils (expires in 30 days default)
- Verify with Bearer token in Authorization header: `Authorization: Bearer <token>`
- Middleware extracts and verifies token, attaches user to `req.user`
- Role checks use `req.user.role` (e.g., "rider", "admin")

### File Upload Handling
- Use `multer.memoryStorage()` (not disk) - files stored as Buffers in MongoDB
- Routes use `upload.fields([{name, maxCount}])` or `upload.single()`
- Access uploaded files via `req.files.fieldName[0].buffer` or `req.file.buffer`
- Limits: 10MB for JSON/form data (set in `server.js`)

## Database & Models

**Key Collections:**
- **Rider**: Stores rider profile, documents (as Buffers), verification status, vehicle type
- **Order**: Links to rider, contains delivery details and OTP verification
- **Admin**: Admin users with approval authority
- **Customer/Manager**: Present in models but routes not fully implemented

**Schema Patterns:**
- Use `{ timestamps: true }` for automatic createdAt/updatedAt
- Use `enum` for status fields (e.g., `["pending", "approved", "rejected"]`)
- Sensitive fields: phone is unique, email is unique+sparse
- Document storage: Always use Buffer type (binary data in MongoDB)

## API Response Convention

Consistent response format:
```javascript
// Success
res.status(201).json({
    success: true,
    message: "Operation successful",
    token: generateToken(user._id),  // If applicable
    rider: { id, name, phone, role } // Sanitized user object
});

// Error
res.status(400).json({ message: "Error description" });
```

## Development Patterns & Conventions

### Environment Configuration
- All secrets in `.env` (MongoDB URI, JWT_SECRET, PORT)
- Use `dotenv.config()` in `Server/server.js`
- Fallback defaults for JWT_SECRET and JWT_EXPIRE in `config/jwt.js`

### Password Security
- Always hash with bcrypt before storing: `await bcrypt.hash(password, 10)`
- Compare on login: `await bcrypt.compare(password, hashedPassword)`

### Running the Project
- Development: `npm run dev` (uses `--watch` flag for auto-reload)
- Production: `npm start`
- No tests currently configured (placeholder in package.json)

### Dependencies
- **express**: Web framework
- **mongoose**: MongoDB ODM
- **jwt**: Token-based authentication
- **bcrypt**: Password hashing
- **multer**: File upload handling (memory storage mode)
- **cors**: Cross-origin requests
- **dotenv**: Environment variable management

## Common Patterns to Reuse

1. **Protected Route Pattern**: Chain `authenticateToken` → `authenticateRider`/`authenticateAdmin`
2. **Document Upload**: Use `multer.memoryStorage()` + `.fields()` for multiple files
3. **Verification Status Flow**: pending → approved/rejected (affects login access)
4. **Sanitized Responses**: Never return hashed passwords; only return `{ id, name, phone, role }`

## Critical Integration Points

- **MongoDB Connection**: `connectDB()` must be called after Express setup (non-blocking)
- **Static HTML Routes**: Serve `index.html` at `/` and `admin.html` at `/adminDashboard` with file existence checks
- **File Paths**: Use `fileURLToPath` and `path.dirname` for ESM compatibility (project uses `"type": "module"`)
- **CORS**: Configured to allow `*` in dev, respects `FRONTEND_URL` in production

## Future Development Notes

- Customer and Manager routes exist as imports but not fully utilized
- Order verification uses OTP (utility exists: `generateOTP`)
- Earnings tracking stub exists but may need completion
- No automated tests - consider adding test suite for critical auth flows
