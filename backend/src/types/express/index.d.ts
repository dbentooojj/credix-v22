import type { SessionUser } from "../../lib/jwt";

declare global {
  namespace Express {
    interface Request {
      user?: SessionUser;
      session?: import("@prisma/client").AuthSession;
    }
  }
}

export {};
