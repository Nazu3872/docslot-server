import { Schema, model, type HydratedDocument, type InferSchemaType } from "mongoose";

export const USER_ROLES = ["patient", "doctor", "admin"] as const;
export type UserRole = (typeof USER_ROLES)[number];

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, select: false },
    googleId: { type: String, default: "" },
    role: { type: String, enum: USER_ROLES, default: "patient", index: true },
    phone: { type: String, default: "", trim: true },
    isBlocked: { type: Boolean, default: false },

    // Doctor profile fields (only meaningful when role === "doctor")
    specialization: { type: String, default: "", trim: true },
    clinic: { type: String, default: "", trim: true },
    fee: { type: Number, default: 0, min: 0 },
    experienceYears: { type: Number, default: 0, min: 0 },
    bio: { type: String, default: "", trim: true, maxlength: 1200 },
  },
  { timestamps: true }
);

userSchema.set("toJSON", {
  transform(_doc, ret: Record<string, unknown>) {
    delete ret.passwordHash;
    delete ret.__v;
    return ret;
  },
});

export type User = InferSchemaType<typeof userSchema>;
export type UserDoc = HydratedDocument<User>;

export const UserModel = model("User", userSchema);
