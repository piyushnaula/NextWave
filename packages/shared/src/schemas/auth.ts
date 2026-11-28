import { z } from 'zod';

const email = z.string().trim().toLowerCase().email().max(254);
/** Length is re-checked on the server against policy.auth.passwordMinLength. */
const password = z
  .string()
  .min(8, 'Use 8+ characters with a number.')
  .max(128)
  .regex(/\d/, 'Use 8+ characters with a number.');
const otpCode = z.string().regex(/^\d{6}$/, 'Enter the 6-digit code.');

export const signupStartSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email,
  password,
});
export const resetStartSchema = z.object({ email, newPassword: password });
/**
 * `flowId` is returned by signup/start and password-reset/start and must come back here. It ties
 * the code to the browser that typed the password: without it, anyone could restart another
 * person's sign-up with their own password and let the owner confirm it with the emailed code.
 */
export const otpVerifySchema = z.object({ email, code: otpCode, flowId: z.string().min(16).max(128) });
export const otpResendSchema = z.object({ email, purpose: z.enum(['SIGNUP', 'RESET', 'CHANGE_PASSWORD']) });
export const loginSchema = z.object({
  email,
  password: z.string().min(1).max(128),
  remember: z.boolean().default(false),
});
export const changePasswordStartSchema = z.object({ currentPassword: z.string().min(1).max(128), newPassword: password });
export const changePasswordVerifySchema = z.object({ code: otpCode });
/** First sign-in of an admin-created staff account: temporary password → permanent password. */
export const setInitialPasswordSchema = z.object({ currentPassword: z.string().min(1).max(128), newPassword: password });


export type SignupStartInput = z.infer<typeof signupStartSchema>;
export type ResetStartInput = z.infer<typeof resetStartSchema>;
export type OtpVerifyInput = z.infer<typeof otpVerifySchema>;
export type LoginInput = z.infer<typeof loginSchema>;
