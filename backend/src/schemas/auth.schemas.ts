import { z } from "zod";

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, "Informe a senha atual.").max(1024),
  newPassword: z.string()
    .refine(value => Array.from(value).length >= 6, "Use pelo menos 6 caracteres.")
    .refine(value => /[\p{P}\p{S}]/u.test(value), "Inclua pelo menos 1 símbolo, como !, @ ou #.")
    .refine(value => Buffer.byteLength(value, "utf8") <= 72, "A nova senha pode ter até 72 bytes."),
});

export const updateProfileSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email(),
});
