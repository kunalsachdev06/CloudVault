import {
  S3Client,
  PutObjectCommand,
  HeadObjectCommand,
  GetObjectCommand,
  CopyObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { CognitoJwtVerifier } from "aws-jwt-verify";
import {
  CognitoIdentityProviderClient,
  SignUpCommand,
  ConfirmSignUpCommand,
  InitiateAuthCommand,
  ForgotPasswordCommand,
  ConfirmForgotPasswordCommand,
  ChangePasswordCommand,
  AdminDisableUserCommand,
  AdminEnableUserCommand,
  GetUserCommand,
  GlobalSignOutCommand,
} from "@aws-sdk/client-cognito-identity-provider";
import type { Version } from "./models.js";
import { previewMime } from "./preview.js";
export function requireEnv(name: string) {
  const v = process.env[name];
  if (!v) throw new Error(`Missing required configuration: ${name}`);
  return v;
}
export class CloudServices {
  readonly s3 = new S3Client({
    region: requireEnv("AWS_REGION"),
    requestChecksumCalculation: "WHEN_REQUIRED",
  });
  readonly cognito = new CognitoIdentityProviderClient({
    region: requireEnv("AWS_REGION"),
  });
  readonly bucket = requireEnv("S3_BUCKET");
  readonly kms = requireEnv("KMS_KEY_ID");
  readonly clientId = requireEnv("COGNITO_CLIENT_ID");
  readonly poolId = requireEnv("COGNITO_USER_POOL_ID");
  readonly verifier = CognitoJwtVerifier.create({
    userPoolId: this.poolId,
    clientId: this.clientId,
    tokenUse: "access",
  });
  async uploadUrl(key: string, type: string, bytes: number) {
    return getSignedUrl(
      this.s3,
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ContentType: type,
        ContentLength: bytes,
        ServerSideEncryption: "aws:kms",
        SSEKMSKeyId: this.kms,
      }),
      { expiresIn: 900 },
    );
  }
  async verifyObject(
    key: string,
    expectedBytes: number,
    type: string,
  ): Promise<Version> {
    const o = await this.s3.send(
      new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
    );
    if (
      o.ContentLength !== expectedBytes ||
      !o.VersionId ||
      o.VersionId === "null" ||
      o.ServerSideEncryption !== "aws:kms" ||
      o.SSEKMSKeyId !== this.kms ||
      o.ContentType !== type
    )
      throw Object.assign(
        new Error(
          "Uploaded object does not match its reservation or encryption policy.",
        ),
        { statusCode: 409 },
      );
    return {
      id: crypto.randomUUID(),
      bytes: o.ContentLength,
      type,
      createdAt: new Date().toISOString(),
      checksum: o.ChecksumSHA256 ?? o.ETag ?? "",
      objectKey: key,
      storageVersionId: o.VersionId,
    };
  }
  async documentUrl(version: Version, name: string, mode: "view" | "download") {
    const inlineType = previewMime(version.type, name);
    const safe = !!inlineType;
    return getSignedUrl(
      this.s3,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: version.objectKey!,
        VersionId: version.storageVersionId,
        ResponseContentType: inlineType ?? "application/octet-stream",
        ResponseContentDisposition: `${mode === "view" && safe ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(name).replace(/'/g, "%27")}`,
      }),
      { expiresIn: 300 },
    );
  }
  async read(version: Version) {
    const result = await this.s3.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: version.objectKey!,
        VersionId: version.storageVersionId,
      }),
    );
    if (
      result.ContentLength !== version.bytes ||
      version.bytes > 25 * 1024 * 1024
    )
      throw new Error("Object size does not match its metadata.");
    if (!result.Body) throw new Error("Document content is unavailable.");
    const bytes = Buffer.from(await result.Body.transformToByteArray());
    if (bytes.length !== version.bytes)
      throw new Error("Object content was incomplete.");
    return bytes;
  }
  async restore(version: Version, key: string) {
    const r = await this.s3.send(
      new CopyObjectCommand({
        Bucket: this.bucket,
        Key: key,
        CopySource: `${this.bucket}/${version.objectKey!.split("/").map(encodeURIComponent).join("/")}?versionId=${encodeURIComponent(version.storageVersionId!)}`,
        ServerSideEncryption: "aws:kms",
        SSEKMSKeyId: this.kms,
      }),
    );
    if (!r.VersionId || r.VersionId === "null")
      throw new Error("S3 versioning must be enabled.");
    return {
      ...version,
      id: crypto.randomUUID(),
      objectKey: key,
      storageVersionId: r.VersionId,
      createdAt: new Date().toISOString(),
    };
  }
  async discardUpload(key: string) {
    try {
      const o = await this.s3.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      if (o.VersionId)
        await this.s3.send(
          new DeleteObjectCommand({
            Bucket: this.bucket,
            Key: key,
            VersionId: o.VersionId,
          }),
        );
    } catch (e) {
      if (
        (e as { $metadata?: { httpStatusCode?: number } }).$metadata
          ?.httpStatusCode !== 404
      )
        throw e;
    }
  }
  async remove(version: Version) {
    await this.s3.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: version.objectKey!,
        VersionId: version.storageVersionId,
      }),
    );
  }
  async signup(email: string, password: string, name: string) {
    await this.cognito.send(
      new SignUpCommand({
        ClientId: this.clientId,
        Username: email,
        Password: password,
        UserAttributes: [
          { Name: "email", Value: email },
          { Name: "name", Value: name },
        ],
      }),
    );
  }
  async profile(token: string) {
    const r = await this.cognito.send(
      new GetUserCommand({ AccessToken: token }),
    );
    const attribute = (name: string) =>
      r.UserAttributes?.find((a) => a.Name === name)?.Value;
    return {
      email: attribute("email") ?? "",
      name: attribute("name") ?? r.Username ?? "CloudVault user",
      cognitoUsername: r.Username,
    };
  }
  async logout(token: string) {
    await this.cognito.send(new GlobalSignOutCommand({ AccessToken: token }));
  }
  async confirm(email: string, code: string) {
    await this.cognito.send(
      new ConfirmSignUpCommand({
        ClientId: this.clientId,
        Username: email,
        ConfirmationCode: code,
      }),
    );
  }
  async login(email: string, password: string) {
    const r = await this.cognito.send(
      new InitiateAuthCommand({
        ClientId: this.clientId,
        AuthFlow: "USER_PASSWORD_AUTH",
        AuthParameters: { USERNAME: email, PASSWORD: password },
      }),
    );
    if (!r.AuthenticationResult?.AccessToken)
      throw Object.assign(
        new Error("This sign-in requires an additional Cognito challenge."),
        { statusCode: 401 },
      );
    return {
      token: r.AuthenticationResult.AccessToken,
      refreshToken: r.AuthenticationResult.RefreshToken,
    };
  }
  async refresh(refreshToken: string) {
    const r = await this.cognito.send(
      new InitiateAuthCommand({
        ClientId: this.clientId,
        AuthFlow: "REFRESH_TOKEN_AUTH",
        AuthParameters: { REFRESH_TOKEN: refreshToken },
      }),
    );
    return { token: r.AuthenticationResult?.AccessToken };
  }
  async forgot(email: string) {
    await this.cognito.send(
      new ForgotPasswordCommand({ ClientId: this.clientId, Username: email }),
    );
  }
  async reset(email: string, code: string, password: string) {
    await this.cognito.send(
      new ConfirmForgotPasswordCommand({
        ClientId: this.clientId,
        Username: email,
        ConfirmationCode: code,
        Password: password,
      }),
    );
  }
  async change(token: string, previous: string, password: string) {
    await this.cognito.send(
      new ChangePasswordCommand({
        AccessToken: token,
        PreviousPassword: previous,
        ProposedPassword: password,
      }),
    );
  }
  async suspend(username: string, suspended: boolean) {
    await this.cognito.send(
      suspended
        ? new AdminDisableUserCommand({
            UserPoolId: this.poolId,
            Username: username,
          })
        : new AdminEnableUserCommand({
            UserPoolId: this.poolId,
            Username: username,
          }),
    );
  }
}
