import { Global, Module } from '@nestjs/common';
import { ConfigModule as NestConfigModule } from '@nestjs/config';
import { resolve } from 'node:path';
import { Env, validateEnv } from './env';

/** Typed wrapper so services read `config.env.X` instead of stringly `get('X')`. */
export class AppConfig {
  constructor(public readonly env: Env) {}
  get isProd() {
    return this.env.NODE_ENV === 'production';
  }
  get isTest() {
    return this.env.NODE_ENV === 'test';
  }
}

@Global()
@Module({
  imports: [
    NestConfigModule.forRoot({
      isGlobal: true,
      envFilePath: [resolve(__dirname, '../../../../.env'), resolve(process.cwd(), '.env')],
    }),
  ],
  providers: [
    {
      provide: AppConfig,
      // NestConfigModule has loaded the .env files into process.env by now; validate + coerce once.
      useFactory: () => new AppConfig(validateEnv(process.env)),
    },
  ],
  exports: [AppConfig],
})
export class ConfigModule {}
