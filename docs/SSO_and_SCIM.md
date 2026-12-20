# Organization SSO and SCIM

Configure each connection on the backend. A connection code ties an IdP to
one organization, workspace and department. Existing accounts can still
use email and password. SCIM-provisioned accounts sign in through their IdP.

Set `SSO_BACKEND_URL` and `FRONTEND_URL` to the application origins. Set
'EKIP_SSO_CONNECTIONS' to a JSON object whose keys are the connection codes
shown to users. Each connection specifies 'protocol', 'orgId', 'workspaceId',
'departmentId', 'defaultRoleId', 'scimTokenEnv', and optionally 'groupsClaim'
(default 'groups') and 'groupRoles'. Group mappings list exact group claim
values and eligible EKIP role IDs in priority order. Removing a group falls
back to the default role at the next successful federated sign-in. Owner
roles are excluded from federation.

| Protocol | Additional fields | IdP setup |
| --- | --- | --- |
| OIDC | issuer, clientId, clientSecretEnv | Confidential client with authorization code flow, PKCE S256, client secret basic, and the registered callback URL |
| SAML | entryPoint, idpIssuer, idpCertificate, spEntityId, optional spPrivateKeyEnv | SP-initiated SAML, signed response and assertion, NameID for the immutable subject, and the registered ACS URL |

The callback for either connection is '/sso/{connection}/callback' on the
backend. Use the SAML HTTP POST binding for responses. Secrets referenced
by environment variable name stay on the backend. OIDC uses the registered
issuer, nonce, PKCE and state. SAML validates signatures, audience and the
request ID with Node-SAML. EKIP consumes a browser-bound one-time exchange
before issuing its regular JWT and refresh token.
[OpenID Connect client](https://github.com/panva/openid-client) |
[Node-SAML](https://github.com/node-saml/node-saml)

## Provisioning

Set a long random bearer secret in the variable named by 'scimTokenEnv'.
Point the IdP at '/scim/v2/{connection}' on the backend. This implementation
supports user create, read, list with userName equality, replace, limited
PATCH for active and userName, and deactivation by DELETE. Set 'externalId'
to the immutable OIDC subject or SAML NameID, and 'userName' to the work
email. Existing local accounts are not linked by email.

Deprovisioning disables the account, advances its session revision, and
revokes its refresh tokens. Reactivating the same account requires a fresh
sign-in. SCIM Groups and bulk operations are outside this deployment's
provisioning profile. Role mapping uses the authenticated IdP group claim.
[SCIM protocol](https://www.rfc-editor.org/rfc/rfc7644)
