// Decoded real development DCR + PKCE access JWT, observed 2026-10-06.
// No token/signature, profile data or jti value is retained. Public IDs and
// original times pin the emitted shape; tests re-sign with a local RSA key
// and shift time claims to now, substituting their configured issuer/resource.
export const clerkOAuthGrant = {
  header: { alg: "RS256", kid: "ins_2ExampleInstanceKid0000000", typ: "at+jwt" },
  payload: {
    aud: "http://localhost:3101/api/mcp", client_id: "ExampleClient000",
    exp: 1791374779, iat: 1791288378,
    iss: "https://example-instance-00.clerk.accounts.dev", jti: "[value withheld]",
    nbf: 1791288368, org_id: "org_2ExampleOrganization000000",
    scope: "openid profile email user:org:read offline_access",
    sub: "user_2ExampleAdministrator0000",
  },
};
