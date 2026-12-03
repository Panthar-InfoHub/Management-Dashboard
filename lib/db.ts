// ── Prisma Client Singleton ──
// Prevents multiple Prisma instances during Next.js hot reload in development.

import { PrismaClient } from "./generated/prisma";
import { PrismaNeon } from "@prisma/adapter-neon";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

const adapter = new PrismaNeon({ 
  connectionString: process.env.DATABASE_URL! 
});

// Reuse the saved client only if it was made by this copy of the Prisma code.
// A hot reload can load the generated client again; a client from the old copy
// then fails to recognise SQL fragments (Prisma.sql) made by the new one and
// sends them to the database as text ("invalid input syntax for type …").
const saved = globalForPrisma.prisma;

export const db =
  saved instanceof PrismaClient
    ? saved
    : new PrismaClient({
        adapter,
        log: ["error"],
      });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;
