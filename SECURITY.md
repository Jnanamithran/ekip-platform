# Security policy

## Reporting a vulnerability

Use [GitHub Security Advisories](https://github.com/Jnanamithran/ekip-platform/security/advisories)
to report vulnerabilities privately when the reporting option is available.
If it is unavailable, contact a repository maintainer privately using the
contact details on their GitHub profile.

Include the affected revision, component, expected boundary, observed
behavior, and the minimum synthetic setup a maintainer needs to investigate.
Keep credentials, real tenant data, document contents, and access tokens
out of public issues and attachments.

## Running EKIP securely

Review the [production deployment checks](docs/10_Deployment_Handbook.md#production-deployment-checks)
before connecting organizational data. Build from maintained revisions, review
dependency advisories, and test rollout and recovery on a separate deployment.
