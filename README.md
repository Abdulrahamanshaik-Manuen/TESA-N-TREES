# Teas & Trees - Rider Management System

A comprehensive Node.js backend system for managing delivery riders with admin verification workflow.

## 🚀 Features

- **Rider Registration**: Complete registration with document upload (Aadhar, PAN, License, RC Book, Selfie)
- **Admin Verification**: Admin dashboard for reviewing and approving/rejecting rider applications
- **Secure Authentication**: JWT-based authentication for both riders and admins
- **File Storage**: Secure document storage in MongoDB
- **Responsive UI**: Modern, mobile-friendly interface with tabbed navigation
- **Real-time Stats**: Dashboard showing pending, approved, and total riders

## 🛠️ Tech Stack

- **Backend**: Node.js, Express.js
- **Database**: MongoDB with Mongoose ODM
- **Authentication**: JWT (JSON Web Tokens)
- **File Upload**: Multer with memory storage
- **Security**: bcrypt for password hashing, CORS enabled
- **Frontend**: Vanilla JavaScript, HTML5, CSS3

## 📁 Project Structure

```
teasntrees_littleh_backend/
├── config/
│   ├── db.js              # Database connection
│   ├── jwt.js             # JWT configuration
│   └── otp.js             # OTP configuration
├── Controllers/
│   ├── adminControllers.js    # Admin operations
│   └── riderControllers.js    # Rider operations
├── Middlewares/
│   └── authMiddleware.js       # Authentication middleware
├── models/
│   ├── admin.js            # Admin user model
│   ├── customer.js         # Customer model
│   ├── manager.js          # Manager model
│   ├── order.js            # Order model
│   └── rider.js            # Rider model
├── Routes/
│   ├── adminRoutes.js      # Admin API routes
│   ├── customerRoutes.js   # Customer routes
│   ├── managerRoutes.js    # Manager routes
│   └── riderRoutes.js      # Rider API routes
├── Server/
│   └── server.js           # Main server file
├── services/
│   └── orderService.js     # Order business logic
├── utils/
│   ├── generateToken.js    # JWT token generation
│   └── otpGenerator.js     # OTP generation
├── index.html              # Frontend interface
├── package.json
└── .env                    # Environment variables
```

## 🚀 Quick Start

### Prerequisites

- Node.js (v16 or higher)
- MongoDB Atlas account or local MongoDB
- npm or yarn

### Installation

1. **Clone the repository**
   ```bash
   git clone <repository-url>
   cd teasntrees_littleh_backend
   ```

2. **Install dependencies**
   ```bash
   npm install
   ```

3. **Environment Setup**
   Create a `.env` file in the root directory:
   ```env
   MONGO_URI=mongodb+srv://username:password@cluster.mongodb.net/database
   PORT=3000
   JWT_SECRET=your-super-secret-jwt-key-here
   ```

4. **Start the Server**
   ```bash
   cd Server
   node server.js
   ```

5. **Access the Application**
   Open your browser and go to: `http://localhost:3000`

## 👥 User Roles

### Rider
- Register with personal details and documents
- Upload required documents (Aadhar, PAN, License, RC Book, Selfie)
- Login after admin approval
- View delivery assignments (future feature)

### Admin
- Login to admin dashboard
- Review pending rider applications
- Approve or reject applications with comments
- View all riders and their status
- Access rider details and documents

## 📡 API Endpoints

### Rider Endpoints
- `POST /api/rider/register` - Register new rider
- `POST /api/rider/login` - Rider login

### Admin Endpoints
- `POST /api/admin/login` - Admin login
- `GET /api/admin/riders/pending` - Get pending riders
- `GET /api/admin/riders` - Get all riders
- `PUT /api/admin/riders/:id/verify` - Verify rider (approve/reject)
- `GET /api/admin/riders/:id/details` - Get rider details

## 🔐 Authentication

The system uses JWT tokens for authentication:

- **Auth Token**: Stored in secure HTTP-only cookie (`token`)
- **API Auth**: Cookie is sent automatically on same-origin requests

Tokens are automatically included in API requests via Authorization header.

## 📊 Database Models

### Rider Model
```javascript
{
  name: String,
  phone: String,
  email: String,
  password: String (hashed),
  Location: String,
  vehicleType: String,
  documents: {
    selfiePhoto: Buffer,
    Aadhar: Buffer,
    PanCardDetails: Buffer,
    licenseNumber: Buffer,
    Rcnumber: Buffer
  },
  verificationStatus: Enum ['pending', 'approved', 'rejected'],
  adminComments: String,
  verifiedBy: ObjectId,
  verifiedAt: Date,
  isActive: Boolean,
  createdAt: Date
}
```

### Admin Model
```javascript
{
  name: String,
  email: String,
  password: String (hashed),
  role: String,
  permissions: [String],
  lastLogin: Date,
  createdAt: Date
}
```

## 🛡️ Security Features

- Password hashing with bcrypt
- JWT token authentication
- File upload validation
- CORS enabled
- Input sanitization
- Role-based access control

## 📱 Frontend Features

- **Tabbed Interface**: Separate tabs for registration, login, and admin dashboard
- **Responsive Design**: Works on desktop and mobile devices
- **Real-time Updates**: Dashboard stats update after actions
- **File Upload**: Drag-and-drop file uploads with preview
- **Status Indicators**: Color-coded verification status
- **Error Handling**: User-friendly error messages

## 🔧 Development

### Adding New Features

1. **Backend**: Add routes in `Routes/`, controllers in `Controllers/`, models in `models/`
2. **Frontend**: Update `index.html` with new tabs/functionality
3. **Database**: Modify models and run migrations if needed

### Testing

1. Start the server
2. Register a rider with documents
3. Login as admin (`admin@teasntrees.com` / `admin123`)
4. Review and approve/reject the rider application

## 🚨 Important Notes

- **File Storage**: Documents are stored as binary data in MongoDB
- **Admin Credentials**: Change default admin password after first login
- **Environment Variables**: Keep `.env` file secure and never commit to version control
- **Production**: Use environment-specific configurations and secure secrets management

## 📝 License

This project is part of the Teas & Trees application suite.

## 🤝 Contributing

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Test thoroughly
5. Submit a pull request

## 📞 Support

For issues or questions, please contact the development team.
