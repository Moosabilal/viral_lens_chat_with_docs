import { Types } from "mongoose";
import { connectDB } from "@/lib/server/db";
import { AppError } from "@/lib/server/errors";
import { UserModel } from "@/lib/server/models";
import type { UserPublic } from "@/lib/types";

export type UserAuthRecord = UserPublic & {
  passwordHash: string;
};

export type CreateUserInput = {
  name: string;
  email: string;
  passwordHash: string;
};

export interface IUserRepository {
  findById(id: string): Promise<UserPublic | null>;
  findByEmailWithPassword(email: string): Promise<UserAuthRecord | null>;
  existsByEmail(email: string): Promise<boolean>;
  create(input: CreateUserInput): Promise<UserPublic>;
}

export class MongooseUserRepository implements IUserRepository {
  async findById(id: string): Promise<UserPublic | null> {
    if (!Types.ObjectId.isValid(id)) {
      return null;
    }

    await connectDB();
    const userDoc = await UserModel.findById(id).select("_id name email").lean();
    if (!userDoc) {
      return null;
    }

    return {
      id: String(userDoc._id),
      name: userDoc.name,
      email: userDoc.email,
    };
  }

  async findByEmailWithPassword(email: string): Promise<UserAuthRecord | null> {
    await connectDB();
    const found = await UserModel.findOne({ email: email.toLowerCase() }).lean();
    if (!found) {
      return null;
    }

    return {
      id: String(found._id),
      name: found.name,
      email: found.email,
      passwordHash: found.passwordHash,
    };
  }

  async existsByEmail(email: string): Promise<boolean> {
    await connectDB();
    const existing = await UserModel.findOne({ email: email.toLowerCase() })
      .select("_id")
      .lean();
    return Boolean(existing);
  }

  async create(input: CreateUserInput): Promise<UserPublic> {
    await connectDB();
    try {
      const created = await UserModel.create({
        name: input.name,
        email: input.email.toLowerCase(),
        passwordHash: input.passwordHash,
      });

      return {
        id: String(created._id),
        name: created.name,
        email: created.email,
      };
    } catch (err) {
      if (
        typeof err === "object" &&
        err !== null &&
        "code" in err &&
        (err as { code?: unknown }).code === 11000
      ) {
        throw new AppError("An account with this email already exists.", 409, "EMAIL_IN_USE");
      }
      throw err;
    }
  }
}

export const userRepository = new MongooseUserRepository();
