import { Body, Controller, HttpCode, Post, Req, Res } from '@nestjs/common';
import {
  changePasswordStartSchema,
  changePasswordVerifySchema,
  loginSchema,
  otpResendSchema,
  otpVerifySchema,
  resetStartSchema,
  setInitialPasswordSchema,
  signupStartSchema,
} from '@nextwave/shared';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { AllowPasswordChange, AuthUser, CurrentUser, Public } from '../../common/decorators/auth.decorators';
import { ZodPipe } from '../../common/pipes/zod.pipe';
import { AuthService } from './auth.service';
import { SessionService } from './session.service';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
  ) {}

  @Public()
  @Post('signup/start')
  @HttpCode(202)
  async signupStart(@Body(new ZodPipe(signupStartSchema)) body: z.infer<typeof signupStartSchema>, @Req() req: Request) {
    return { ok: true, ...(await this.auth.signupStart(body, req.ip ?? 'unknown')) };
  }

  @Public()
  @Post('signup/verify')
  @HttpCode(200)
  signupVerify(@Body(new ZodPipe(otpVerifySchema)) body: z.infer<typeof otpVerifySchema>, @Req() req: Request) {
    return this.auth.signupVerify(body.email, body.code, body.flowId, req.ip ?? 'unknown');
  }

  @Public()
  @Post('password-reset/start')
  @HttpCode(202)
  async resetStart(@Body(new ZodPipe(resetStartSchema)) body: z.infer<typeof resetStartSchema>, @Req() req: Request) {
    return { ok: true, ...(await this.auth.resetStart(body, req.ip ?? 'unknown')) };
  }

  @Public()
  @Post('password-reset/verify')
  @HttpCode(200)
  async resetVerify(@Body(new ZodPipe(otpVerifySchema)) body: z.infer<typeof otpVerifySchema>, @Req() req: Request) {
    await this.auth.resetVerify(body.email, body.code, body.flowId, req.ip ?? 'unknown');
    return { ok: true };
  }

  @Public()
  @Post('otp/resend')
  @HttpCode(202)
  async resend(@Body(new ZodPipe(otpResendSchema)) body: z.infer<typeof otpResendSchema>) {
    await this.auth.resend(body.email, body.purpose);
    return { ok: true };
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  login(@Body(new ZodPipe(loginSchema)) body: z.infer<typeof loginSchema>, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.auth.login(body, req, res);
  }

  /** Cookie-authenticated; SameSite=Lax + a path-scoped cookie keep cross-site requests from using it. */
  @Public()
  @Post('refresh')
  @HttpCode(200)
  refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    return this.auth.refresh(req, res);
  }

  @Public()
  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.sessions.revokeByCookie(req);
    this.sessions.clearCookie(res);
  }

  @AllowPasswordChange()
  @Post('logout-all')
  @HttpCode(204)
  async logoutAll(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) res: Response) {
    await this.sessions.revokeAllForUser(user.id);
    this.sessions.clearCookie(res);
  }

  /** Temporary password → permanent password (first sign-in of an admin-created staff account). */
  @AllowPasswordChange()
  @Post('password/initial')
  @HttpCode(200)
  setInitial(@CurrentUser() user: AuthUser, @Body(new ZodPipe(setInitialPasswordSchema)) body: z.infer<typeof setInitialPasswordSchema>) {
    return this.auth.setInitialPassword(user.id, user.sessionId, body.currentPassword, body.newPassword);
  }

  @Post('password/change/start')
  @HttpCode(202)
  changeStart(@CurrentUser() user: AuthUser, @Body(new ZodPipe(changePasswordStartSchema)) body: z.infer<typeof changePasswordStartSchema>) {
    return this.auth.changePasswordStart(user.id, body.currentPassword, body.newPassword);
  }

  @Post('password/change/verify')
  @HttpCode(200)
  changeVerify(@CurrentUser() user: AuthUser, @Body(new ZodPipe(changePasswordVerifySchema)) body: z.infer<typeof changePasswordVerifySchema>) {
    return this.auth.changePasswordVerify(user.id, user.sessionId, body.code);
  }
}
