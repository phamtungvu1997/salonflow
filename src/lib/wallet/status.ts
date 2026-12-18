import { WALLET_SANDBOX_STATUS } from "@/shared/mobile-contracts";

export { WALLET_SANDBOX_STATUS };

export type WalletEnv = {
  applePassCertPem: string;
  applePassKeyPem: string;
  appleWwdrPem: string;
  applePassTypeIdentifier: string;
  appleTeamIdentifier: string;
  appleApnsKeyP8: string;
  appleApnsKeyId: string;
  appleApnsSandbox: boolean;
  googleSaPrivateKey: string;
  googleSaClientEmail: string;
  googleWalletIssuerId: string;
  googleWalletClassId: string;
  publicAppUrl: string;
};

export function readWalletEnv(env: NodeJS.ProcessEnv = process.env): WalletEnv {
  return {
    applePassCertPem: env.APPLE_PASS_CERT_PEM ?? "",
    applePassKeyPem: env.APPLE_PASS_KEY_PEM ?? "",
    appleWwdrPem: env.APPLE_WWDR_PEM ?? "",
    applePassTypeIdentifier: env.APPLE_PASS_TYPE_IDENTIFIER || "pass.de.jeannie.salonflow",
    appleTeamIdentifier: env.APPLE_TEAM_IDENTIFIER || "SANDBOX",
    appleApnsKeyP8: env.APPLE_APNS_KEY_P8 ?? "",
    appleApnsKeyId: env.APPLE_APNS_KEY_ID ?? "",
    appleApnsSandbox: env.APPLE_APNS_SANDBOX !== "false",
    googleSaPrivateKey: env.GOOGLE_SA_PRIVATE_KEY ?? "",
    googleSaClientEmail: env.GOOGLE_SA_CLIENT_EMAIL ?? "",
    googleWalletIssuerId: env.GOOGLE_WALLET_ISSUER_ID ?? "",
    googleWalletClassId: env.GOOGLE_WALLET_CLASS_ID || "salonflow.loyalty",
    publicAppUrl: env.PUBLIC_APP_URL || "http://127.0.0.1:3000",
  };
}

export function walletSandbox(env: NodeJS.ProcessEnv = process.env): boolean {
  const config = readWalletEnv(env);
  return !config.applePassCertPem || !config.appleApnsKeyP8 || !config.googleSaPrivateKey;
}
