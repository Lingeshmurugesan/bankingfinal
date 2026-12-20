import Database from "better-sqlite3";
import path from "node:path";

const dbFile = process.env.DB_PATH || "banking.db";
const db = new Database(path.resolve(process.cwd(), dbFile));

db.exec(`
  CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email_id TEXT UNIQUE NOT NULL,
    contact_no TEXT NOT NULL,
    bank_account_no TEXT UNIQUE NOT NULL,
    bank_balance REAL NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bank_account_no TEXT NOT NULL,
    type TEXT NOT NULL,
    amount REAL NOT NULL,
    updated_balance REAL NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (bank_account_no) REFERENCES customers(bank_account_no)
  );
`);

export function seedDatabase() {
  const initialCustomers = [
    {
      name: "Alice Tan",
      email_id: "alice.tan@example.com",
      contact_no: "+60123456789",
      bank_account_no: "ACC1001",
      bank_balance: 5000,
    },
    {
      name: "Bob Lim",
      email_id: "bob.lim@example.com",
      contact_no: "+60198765432",
      bank_account_no: "ACC1002",
      bank_balance: 2500,
    },
  ];

  const insertStmt = db.prepare(`
    INSERT OR IGNORE INTO customers (name, email_id, contact_no, bank_account_no, bank_balance)
    VALUES (@name, @email_id, @contact_no, @bank_account_no, @bank_balance)
  `);

  const seedMany = db.transaction((customers) => {
    for (const customer of customers) {
      insertStmt.run(customer);
    }
  });

  seedMany(initialCustomers);
}

seedDatabase();

export default db;
