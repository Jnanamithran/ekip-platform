import { useEffect, useState } from "react";
import { Copy, KeyRound, ShieldCheck } from "lucide-react";
import { apiFetch } from "../lib/apiClient";
import Badge from "../components/ui/Badge";
import Button from "../components/ui/Button";
import Card from "../components/ui/Card";
import Input from "../components/ui/Input";
import Select from "../components/ui/Select";
import StatusBanner from "../components/ui/StatusBanner";

export default function SsoSettings() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const [protocol, setProtocol] = useState("oidc");
  const [code, setCode] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [defaultRoleId, setDefaultRoleId] = useState("");
  const [issuer, setIssuer] = useState("");
  const [clientId, setClientId] = useState("");
  const [entryPoint, setEntryPoint] = useState("");
  const [idpIssuer, setIdpIssuer] = useState("");
  const [generated, setGenerated] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiFetch("/admin/sso")
      .then((res) => {
        setData(res);
        if (res.departments?.[0]) setDepartmentId(res.departments[0].id);
        if (res.roles?.[0]) setDefaultRoleId(res.roles[0].id);
      })
      .catch((err) => setError(err.message));
  }, []);

  async function copyText(label, value) {
    await navigator.clipboard.writeText(value);
    setCopied(label);
    setTimeout(() => setCopied(""), 2000);
  }

  async function generate(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const res = await apiFetch("/admin/sso/generate", {
        method: "POST",
        body: JSON.stringify({
          code,
          protocol,
          department_id: departmentId,
          default_role_id: defaultRoleId,
          issuer,
          client_id: clientId,
          entry_point: entryPoint,
          idp_issuer: idpIssuer,
        }),
      });
      setGenerated(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {error && <StatusBanner tone="error" message={error} />}

      <Card className="p-5">
        <div className="flex items-center gap-2">
          <ShieldCheck className="size-4 text-content" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-content">Active SSO Connections</h2>
          <Badge tone="neutral">Owner only</Badge>
        </div>
        {data?.connections?.length ? (
          <div className="mt-4 divide-y divide-line">
            {data.connections.map((conn) => (
              <div key={conn.code} className="space-y-2 py-3 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-sm font-semibold text-content">{conn.code}</span>
                  <Badge tone="neutral">{conn.protocol.toUpperCase()}</Badge>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-secondary">
                  <span className="font-mono">Callback: {conn.callbackUrl}</span>
                  <Button size="sm" variant="ghost" onClick={() => copyText("Callback URL", conn.callbackUrl)}>
                    <Copy className="size-3.5" /> Copy
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-secondary">
                  <span className="font-mono">SCIM: {conn.scimUrl}</span>
                  <Button size="sm" variant="ghost" onClick={() => copyText("SCIM URL", conn.scimUrl)}>
                    <Copy className="size-3.5" /> Copy
                  </Button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-3 text-sm text-secondary">
            No SSO connections are active yet. Use the generator below to create one, then paste the snippet into your backend <code>.env</code> and restart.
          </p>
        )}
      </Card>

      <Card className="p-5">
        <div className="flex items-center gap-2">
          <KeyRound className="size-4 text-content" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-content">Generate SSO &amp; SCIM Configuration</h2>
        </div>
        <form onSubmit={generate} className="mt-4 space-y-3.5">
          <div className="grid gap-3.5 sm:grid-cols-2">
            <Input
              id="sso-code"
              label="Organization SSO code"
              placeholder="acme"
              value={code}
              onChange={(e) => setCode(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))}
              required
            />
            <Select id="sso-protocol" label="Protocol" value={protocol} onChange={(e) => setProtocol(e.target.value)}>
              <option value="oidc">OIDC (Okta, Google, Entra, Keycloak)</option>
              <option value="saml">SAML 2.0</option>
            </Select>
          </div>
          <div className="grid gap-3.5 sm:grid-cols-2">
            <Select id="sso-dept" label="Default department" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
              {(data?.departments || []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </Select>
            <Select id="sso-role" label="Default role (non-Owner)" value={defaultRoleId} onChange={(e) => setDefaultRoleId(e.target.value)}>
              {(data?.roles || []).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select>
          </div>
          {protocol === "oidc" ? (
            <div className="grid gap-3.5 sm:grid-cols-2">
              <Input id="sso-issuer" label="OIDC Issuer URL" placeholder="https://idp.example.org" value={issuer} onChange={(e) => setIssuer(e.target.value)} />
              <Input id="sso-client-id" label="Client ID" placeholder="your-client-id" value={clientId} onChange={(e) => setClientId(e.target.value)} />
            </div>
          ) : (
            <div className="grid gap-3.5 sm:grid-cols-2">
              <Input id="sso-entry" label="SAML Entry Point URL" placeholder="https://idp.example.org/sso/saml" value={entryPoint} onChange={(e) => setEntryPoint(e.target.value)} />
              <Input id="sso-idp-issuer" label="IdP Issuer" placeholder="https://idp.example.org" value={idpIssuer} onChange={(e) => setIdpIssuer(e.target.value)} />
            </div>
          )}
          <Button type="submit" disabled={busy || !code || !departmentId || !defaultRoleId}>
            {busy ? "Generating…" : "Generate .env config"}
          </Button>
        </form>

        {generated && (
          <div className="mt-5 space-y-2 rounded-lg border border-line bg-rail p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-content">
                Add this to your backend <code>.env</code> and restart:
              </span>
              <Button size="sm" variant="secondary" onClick={() => copyText("config snippet", generated.envSnippet)}>
                <Copy className="size-3.5" /> {copied === "config snippet" ? "Copied!" : "Copy snippet"}
              </Button>
            </div>
            <pre className="overflow-x-auto rounded bg-surface p-3 font-mono text-xs text-content">{generated.envSnippet}</pre>
            <p className="text-xs text-secondary">
              Callback URL for your IdP: <code className="font-mono text-content">{generated.callbackUrl}</code>
            </p>
            <p className="text-xs text-secondary">
              SCIM endpoint: <code className="font-mono text-content">{generated.scimUrl}</code>
            </p>
          </div>
        )}
      </Card>
    </div>
  );
}
