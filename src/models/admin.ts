import mongoose, { Schema, type InferSchemaType } from "mongoose";

const adminUserSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true },
    role: { type: String, enum: ["owner", "staff"], default: "staff" },
    passwordHash: { type: String, required: true },
    totpSecretEnc: { type: String },
    totpEnabled: { type: Boolean, default: false },
    lastTotpStep: { type: Number, default: 0 },
    recoveryCodeHashes: { type: [String], default: [] },
    failedLogins: { type: Number, default: 0 },
    lockedUntil: { type: Date },
    lastLoginAt: { type: Date },
    disabled: { type: Boolean, default: false },
  },
  { timestamps: true },
);

export type AdminUserDoc = InferSchemaType<typeof adminUserSchema> & { _id: mongoose.Types.ObjectId };
export const AdminUser: mongoose.Model<any> = mongoose.model("AdminUser", adminUserSchema);

const sessionSchema = new Schema(
  {
    tokenHash: { type: String, required: true, unique: true },
    userId: { type: Schema.Types.ObjectId, ref: "AdminUser", required: true, index: true },
    /** "password" = password ok, second factor pending. "full" = signed in. */
    stage: { type: String, enum: ["password", "full"], required: true },
    csrfToken: { type: String, required: true },
    ip: String,
    userAgent: String,
    expiresAt: { type: Date, required: true },
    lastSeenAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Session: mongoose.Model<any> = mongoose.model("Session", sessionSchema);
