import express from "express";
import crypto from "node:crypto";
import path from "node:path";
import fs from "node:fs";
import swaggerUi from "swagger-ui-express";
import db, { seedDatabase } from "./db.js";

const app = express();
app.use(express.json());

// Ensure initial customers exist whenever app.js initializes
seedDatabase();

// Serve Swagger UI if swagger-output.json exists
const swaggerFile = path.resolve(process.cwd(), "docs/swagger-output.json");
if (fs.existsSync(swaggerFile)) {
  const swaggerDocument = JSON.parse(fs.readFileSync(swaggerFile, "utf8"));
  app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(swaggerDocument));
}

// In-memory token store (auto-expires after TOKEN_EXPIRY_MS)
const activeTokens = new Map();
const TOKEN_TTL = Number(process.env.TOKEN_EXPIRY_MS) || 5 * 60 * 1000;

function generateToken(role) {
  const token = crypto.randomBytes(24).toString("hex");
  activeTokens.set(token, {
    role,
    expiresAt: Date.now() + TOKEN_TTL,
  });
  return token;
}

// Clean up expired tokens every 60 seconds
setInterval(() => {
  const now = Date.now();
  for (const [token, data] of activeTokens.entries()) {
    if (data.expiresAt <= now) {
      activeTokens.delete(token);
    }
  }
}, 60 * 1000).unref();

// Middleware: Verify Bearer Token
function verifyToken(req, res, next) {
  const authHeader = req.headers["authorization"];
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Missing or invalid Authorization header" });
  }

  const token = authHeader.split(" ")[1];
  const session = activeTokens.get(token);

  if (!session || session.expiresAt <= Date.now()) {
    activeTokens.delete(token);
    return res.status(401).json({ error: "Token is invalid or expired" });
  }

  req.user = { role: session.role };
  next();
}

// Middleware: Require Admin Role
function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== "admin") {
    return res.status(403).json({ error: "Forbidden: Admin role required" });
  }
  next();
}

// 1. Health Check (Public)
app.get("/health", (req, res) => {
  res.status(200).json({ status: "OK", timestamp: new Date().toISOString() });
});

// 2. Generate Bearer Token (Public - Requires explicit "admin" or "user" role)
app.post("/auth/token", (req, res) => {
  const requestedRole = req.body?.role;
  if (requestedRole !== "admin" && requestedRole !== "user") {
    return res.status(400).json({ error: "Valid role ('admin' or 'user') is required" });
  }

  const accessToken = generateToken(requestedRole);
  res.status(200).json({
    access_token: accessToken,
    token_type: "Bearer",
    role: requestedRole,
    expires_in_seconds: Math.floor(TOKEN_TTL / 1000),
  });
});

// 3. Re-seed Initial Customers (Protected: Bearer + Admin)
app.post("/seed", verifyToken, requireAdmin, (req, res) => {
  seedDatabase();
  const customers = db.prepare("SELECT * FROM customers").all();
  res.status(200).json({ message: "Database seeded successfully", customers });
});

// 4. Create Customer (Protected: Bearer + Admin)
app.post("/customers", verifyToken, requireAdmin, (req, res) => {
  const { name, email_id, contact_no, bank_account_no, bank_balance } = req.body;

  if (!name || !email_id || !contact_no || !bank_account_no || bank_balance === undefined) {
    return res.status(400).json({ error: "All customer fields are required" });
  }

  try {
    const stmt = db.prepare(`
      INSERT INTO customers (name, email_id, contact_no, bank_account_no, bank_balance)
      VALUES (?, ?, ?, ?, ?)
    `);
    const result = stmt.run(name, email_id, contact_no, String(bank_account_no), Number(bank_balance));
    const created = db.prepare("SELECT * FROM customers WHERE id = ?").get(result.lastInsertRowid);
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// 5. Get All Customers (Protected: Bearer + Admin)
app.get("/customers", verifyToken, requireAdmin, (req, res) => {
  const customers = db.prepare("SELECT * FROM customers").all();
  res.status(200).json(customers);
});

// 6. Get Single Customer by ID (Protected: Bearer + Admin)
app.get("/customers/:id", verifyToken, requireAdmin, (req, res) => {
  const customer = db.prepare("SELECT * FROM customers WHERE id = ?").get(req.params.id);
  if (!customer) {
    return res.status(404).json({ error: "Customer not found" });
  }
  res.status(200).json(customer);
});

// 7. Partial Update Customer (Protected: Bearer + Admin)
app.patch("/customers/:id", verifyToken, requireAdmin, (req, res) => {
  const existing = db.prepare("SELECT * FROM customers WHERE id = ?").get(req.params.id);
  if (!existing) {
    return res.status(404).json({ error: "Customer not found" });
  }

  const updatedName = req.body.name ?? existing.name;
  const updatedEmail = req.body.email_id ?? existing.email_id;
  const updatedContact = req.body.contact_no ?? existing.contact_no;

  db.prepare(`
    UPDATE customers
    SET name = ?, email_id = ?, contact_no = ?
    WHERE id = ?
  `).run(updatedName, updatedEmail, updatedContact, req.params.id);

  const updated = db.prepare("SELECT * FROM customers WHERE id = ?").get(req.params.id);
  res.status(200).json(updated);
});

// 8. Delete Customer (Protected: Bearer + Admin)
app.delete("/customers/:id", verifyToken, requireAdmin, (req, res) => {
  const result = db.prepare("DELETE FROM customers WHERE id = ?").run(req.params.id);
  if (result.changes === 0) {
    return res.status(404).json({ error: "Customer not found" });
  }
  res.status(200).json({ message: "Customer deleted successfully" });
});

// 9. Create Transaction / Transfer (Protected: Bearer + Admin)
app.post("/transactions", verifyToken, requireAdmin, (req, res) => {
  const { bank_account_no, type, amount } = req.body;
  const numericAmount = Number(amount);

  if (!bank_account_no || !type || isNaN(numericAmount) || numericAmount <= 0) {
    return res.status(400).json({ error: "Valid bank_account_no, type (credit/debit), and positive amount are required" });
  }

  const customer = db.prepare("SELECT * FROM customers WHERE bank_account_no = ?").get(String(bank_account_no));
  if (!customer) {
    return res.status(404).json({ error: "Account not found" });
  }

  if (type === "debit" && customer.bank_balance < numericAmount) {
    return res.status(400).json({ errorCode: "TRF1001", error: "Insufficient balance" });
  }

  const newBalance = type === "credit"
    ? customer.bank_balance + numericAmount
    : customer.bank_balance - numericAmount;

  db.prepare("UPDATE customers SET bank_balance = ? WHERE bank_account_no = ?")
    .run(newBalance, String(bank_account_no));

  const txResult = db.prepare(`
    INSERT INTO transactions (bank_account_no, type, amount, updated_balance)
    VALUES (?, ?, ?, ?)
  `).run(String(bank_account_no), type, numericAmount, newBalance);

  const transaction = db.prepare("SELECT * FROM transactions WHERE id = ?").get(txResult.lastInsertRowid);
  res.status(201).json(transaction);
});

export default app;
