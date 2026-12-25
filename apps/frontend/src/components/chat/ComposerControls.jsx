import { useRef, useState } from "react";
import { Database, Hourglass, Plus, SlidersHorizontal } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../lib/AuthContext";
import { uploadDocument } from "../../lib/apiClient";
import Button from "../ui/Button";
import Modal from "../ui/Modal";
import Select from "../ui/Select";
import StatusBanner from "../ui/StatusBanner";
import Switch from "../ui/Switch";
import ScopeFields from "./ScopeFields";
import { modelOptions } from "../account/Preferences";

const sourceLabels = { auto: "Auto", documents: "Documents", sql: "SQL", research: "Deep Research" };

export default function ComposerControls({ state, update, model, mode, setMode,
  canSearchDocuments, dataSources, database, sourceId, setSourceId, pending, verifyClaim, toggleClaim }) {
  const { user, bootstrap } = useAuth();
  const navigate = useNavigate();
  const [panel, setPanel] = useState("");
  const [issue, setIssue] = useState("");
  const [uploading, setUploading] = useState(false);
  const picker = useRef(null);
  const capabilities = bootstrap?.capabilities;
  const modelChoices = bootstrap?.availableModels || [];

  async function attach(file) {
    if (!file) return;
    setUploading(true); setIssue("");
    try {
      const result = await uploadDocument(file, () => {}, [user.role_id], user.department_id);
      if (result.document_id) {
        const ids = [...new Set([...(state.scope.documentIds || []), result.document_id])];
        update({ scope: { ...state.scope, documentIds: ids } });
        setIssue("File queued for indexing. It becomes searchable when indexing finishes.");
      }
    } catch (failure) { setIssue(failure.message); }
    finally { setUploading(false); }
  }

  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {canSearchDocuments && <Button type="button" size="icon" variant="ghost" aria-label="Attach documents"
          title="Attach documents" disabled={pending} onClick={() => { setIssue(""); setPanel("attach"); }}><Plus size={18} /></Button>}
        <Button type="button" variant="secondary" aria-label="Search settings" title="Search settings"
          onClick={() => { setIssue(""); setPanel("scope"); }}><SlidersHorizontal size={16} />{sourceLabels[mode]}</Button>
        {canSearchDocuments && <>
          {model?.thinking && <Button type="button" size="icon" variant={state.thinking ? "primary" : "ghost"} disabled={pending}
            aria-label="Thinking" aria-pressed={state.thinking} title="Thinking" onClick={() => update({ thinking: !state.thinking })}>
            <Hourglass size={16} />
          </Button>}
        </>}
      </div>
      {canSearchDocuments && <div className="ml-auto mr-2 flex min-w-0 items-center gap-2">
        <Select aria-label="Chat model" value={modelChoices.some(({ id }) => id === state.modelId) ? state.modelId : ""}
          disabled={pending} wrapperClassName="max-w-60" onChange={(event) => update({ modelId: event.target.value })}>
          {modelOptions(modelChoices)}
        </Select>
      </div>}
      {panel && <Modal title={panel === "attach" ? "Attach documents" : "Search settings"} onClose={() => setPanel("")}>
        <div className="space-y-3">
          {panel === "scope" && <>
            <Select label="Answer mode" value={mode} onChange={(event) => {
              if (event.target.value === "compare") { setPanel(""); navigate("/app/compare"); }
              else setMode(event.target.value);
            }}>
              <option value="auto" disabled={!canSearchDocuments || !dataSources.length}>Auto</option>
              {canSearchDocuments && <option value="documents">Documents</option>}
              <option value="sql" disabled={!dataSources.length}>SQL</option>
              {canSearchDocuments && <option value="compare">Compare</option>}
              {canSearchDocuments && <option value="research">Deep Research</option>}
            </Select>
            {database && <Select label="Database source" value={sourceId === "auto" ? database.id : sourceId}
              onChange={(event) => setSourceId(event.target.value)}>
              {dataSources.map((source) => <option key={source.id} value={source.id}>{source.name}</option>)}
            </Select>}
            {canSearchDocuments && <Switch label="Verify claim" icon={Database} checked={verifyClaim} onChange={toggleClaim} />}
          </>}
          {canSearchDocuments && <ScopeFields value={state.scope} documentsOnly={panel === "attach"} date={panel === "scope"}
            onChange={(value) => update({ scope: value })} />}
          {panel === "attach" && capabilities?.canUploadDocs && <>
            <input type="file" ref={picker} hidden accept=".pdf,.docx,.xlsx,.csv,.txt,.pptx,.md,.markdown,.png,.jpg,.jpeg,.webp,.gif,.bmp,.tiff,.tif"
              onChange={(event) => { const file = event.target.files[0]; event.target.value = ""; attach(file); }} />
            <Button type="button" variant="secondary" disabled={uploading} onClick={() => picker.current?.click()}>
              {uploading ? "Uploading…" : "Upload file"}
            </Button>
          </>}
          {issue && <StatusBanner tone="info" message={issue} />}
          {model?.external && <StatusBanner tone="warning" message={model.allowRestrictedDocs
            ? "This model can receive internal excerpts. Requests leave your local network."
            : "Choose a local model to search workspace documents."} />}
        </div>
      </Modal>}
    </>
  );
}
