import { Global, Module } from '@nestjs/common';
import { TokenService } from './token.service';

/** Token verification is needed by the global guard and the socket gateway, so it is global. */
@Global()
@Module({ providers: [TokenService], exports: [TokenService] })
export class AuthCoreModule {}
