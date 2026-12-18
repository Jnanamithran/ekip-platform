import { useState } from "react";
import Button from "../ui/Button";

export default function ChatSidebar({
  conversations,
  conversationId,
  disabled,
  canShare,
  onNew,
  onOpen,
  onAction,
}) {
  const [menuId, setMenuId] = useState("");

  return (
    <aside className="sticky top-0 flex h-[calc(100dvh-var(--header-height)-4rem)] w-64 shrink-0 flex-col border-r border-line bg-surface pr-3">
      <Button type="button" className="mb-3 w-full" disabled={disabled} onClick={onNew}>New chat</Button>
      <h2 className="px-2 pb-2 text-xs font-semibold uppercase tracking-wide text-muted">Your chats</h2>
      <nav aria-label="Chat history" className="min-h-0 flex-1 overflow-y-auto">
        <ul className="space-y-1">
          {conversations.map((conversation) => (
            <li key={conversation.id} className="relative flex min-w-0 items-center gap-1">
              <button
                type="button"
                onClick={() => { setMenuId(""); onOpen(conversation.id); }}
                disabled={disabled}
                aria-current={conversationId === conversation.id ? "page" : undefined}
                className="min-h-10 min-w-0 flex-1 truncate rounded-md px-3 text-left text-sm text-content hover:bg-subtle aria-[current=page]:bg-accent-subtle aria-[current=page]:font-medium"
                title={conversation.title}
              >
                {conversation.shared ? "Shared · " : ""}{conversation.title}
              </button>
              {!conversation.shared && (
                <div className="relative shrink-0">
                  <button
                    type="button"
                    className="size-9 rounded-md text-lg leading-none text-muted hover:bg-subtle hover:text-content"
                    aria-label={`Actions for ${conversation.title}`}
                    aria-expanded={menuId === conversation.id}
                    onClick={() => setMenuId(menuId === conversation.id ? "" : conversation.id)}
                  >
                    ⋯
                  </button>
                  {menuId === conversation.id && (
                    <div className="absolute right-0 top-9 z-40 min-w-36 rounded-md border border-line bg-surface p-1 shadow-lg">
                      {[...(canShare ? ["share"] : []), "rename", "delete"].map((type) => (
                        <button
                          key={type}
                          type="button"
                          className={`block min-h-9 w-full rounded px-3 text-left text-sm capitalize hover:bg-subtle ${type === "delete" ? "text-danger" : "text-content"}`}
                          onClick={() => { setMenuId(""); onAction(type, conversation); }}
                        >
                          {type}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
        {!conversations.length && <p className="px-2 text-sm text-muted">Your chats will appear here.</p>}
      </nav>
    </aside>
  );
}
