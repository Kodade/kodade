export const DEV_LICENSE_PUBLIC_KEY =
  "bd988e92baec2f89a211b271c62cb70a6027f712ee9c76a6d036de7d922cc9f5";

const configuredLicensePublicKey =
  typeof __KODADE_LICENSE_PUBLIC_KEY__ === "string" ? __KODADE_LICENSE_PUBLIC_KEY__ : "";

export const LICENSE_PUBLIC_KEY: string =
  configuredLicensePublicKey || DEV_LICENSE_PUBLIC_KEY;
