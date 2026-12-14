import { Types } from "mongoose";
import {
  hashPassword,
  signSessionToken,
  verifyPassword,
  verifySessionToken,
} from "@/lib/server/auth";
import { AppError } from "@/lib/server/errors";
import type { UserPublic } from "@/lib/types";
import {
  userRepository,
  type IUserRepository,
} from "@/server/repositories/user.repository";

export type SignupInput = {
  name: string;
  email: string;
  password: string;
};

export type LoginInput = {
  email: string;
  password: string;
};

export type AuthResult = {
  user: UserPublic;
  token: string;
};

export class AuthService {
  constructor(private readonly users: IUserRepository = userRepository) {}

  async signup(input: SignupInput): Promise<AuthResult> {
    const email = input.email.trim().toLowerCase();
    const name = input.name.trim();

    const exists = await this.users.existsByEmail(email);
    if (exists) {
      throw new AppError("An account with this email already exists.", 409, "EMAIL_IN_USE");
    }

    const passwordHash = await hashPassword(input.password);
    const user = await this.users.create({
      name,
      email,
      passwordHash,
    });

    const token = await signSessionToken(user);
    return { user, token };
  }

  async login(input: LoginInput): Promise<AuthResult> {
    const email = input.email.trim().toLowerCase();

    const found = await this.users.findByEmailWithPassword(email);
    if (!found) {
      throw new AppError("Invalid email or password.", 401, "INVALID_CREDENTIALS");
    }

    const valid = await verifyPassword(input.password, found.passwordHash);
    if (!valid) {
      throw new AppError("Invalid email or password.", 401, "INVALID_CREDENTIALS");
    }

    const user: UserPublic = {
      id: found.id,
      name: found.name,
      email: found.email,
    };

    const token = await signSessionToken(user);
    return { user, token };
  }

  async getUserById(id: string): Promise<UserPublic | null> {
    if (!Types.ObjectId.isValid(id)) {
      return null;
    }
    return this.users.findById(id);
  }

  async authenticateToken(token: string): Promise<UserPublic | null> {
    const parsed = await verifySessionToken(token);
    if (!parsed) {
      return null;
    }
    return this.getUserById(parsed.id);
  }
}

export const authService = new AuthService();
