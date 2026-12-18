# PizzaHub Server

PizzaHub Server is a REST API that manages users, products, orders, vendor memberships and payments for the PizzaHub marketplace.

## Live Server

https://pizzahub-server-eare.onrender.com

## Key Features

- REST API for product and order management.
- JWT verification and role-based authorization.
- Product creation, updating and deletion.
- Product search, filtering and sorting.
- Customer and vendor order management.
- Admin user management and product approval.
- Free and Premium vendor membership management.
- Stripe payment and webhook integration.
- Transaction history and dashboard statistics.
- User profile management.
- Data validation and error handling.

## Technologies Used

- Node.js
- Express.js
- MongoDB
- JWT
- Jose
- Stripe
- CORS
- Dotenv

## Installation

Clone the repository:

```bash
git clone https://github.com/marufibnehossain/PizzaHub-Server.git
cd PizzaHub-Server
npm install
```

Create a `.env` file with the required environment variables:

```env
PORT=5000
MONGODB_URI=
CLIENT_URL=http://localhost:3000
JWKS_URL=http://localhost:3000/api/auth/jwks
JWT_ISSUER=http://localhost:3000
JWT_AUDIENCE=http://localhost:3000
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
```

Run the server:

```bash
npm run dev
```

## Client Repository

https://github.com/marufibnehossain/PizzaHub-Client

## Live Website

https://pizza-hub-client-smoky.vercel.app