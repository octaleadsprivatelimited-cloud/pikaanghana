import { useCallback, useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { staffPermissionGroups, staffPresets } from "../../../commerce-api/src/local-staff-contract";
import { CommerceApiError, commerceApi } from "@/lib/commerce-api";
import { AdminStaffLocations, PersonalStaffLocations } from "./AdminStaffLocations";
import { AdminStaffImport } from "./AdminStaffImport";
import { PersonalStaffAssignments } from "./PersonalStaffAssignments";
import { localCampaignHost } from "@/lib/local-campaign-tracking";
import "./admin-commerce-evidence.css";

type StaffRole = { id: string; name: string; permissions: string[] };
type Member = {
  id: string; displayName: string; email: string; department: string; designation: string; phone: string | null;
  role: { id: string; name: string }; revision: number; status: "ACTIVE" | "INVITED" | "SUSPENDED" | "REMOVED"; expiresAt: string | null; allowedCidrs: string[] | null; requirePasskey: boolean; photo?: string | null;
};
type Directory = { members: Member[]; count: number; pages: number };
type Participation = { id: string; action: string; resource: string; createdAt: string; user?: { name: string } | null };
type Signin = { id: string; kind: string; device: string; createdAt: string; user?: { name: string } | null };
type Activity = { activity: Participation[]; signins: Signin[]; rapidFailures: number };
type Task = { id: string; title: string; dueOn: string; completedAt: string | null; order?: { id: string; number: string } | null };
type Tasks = { pending: Task[]; completed: Task[]; today: string };

const errorMessage = (error: unknown) => error instanceof Error ? error.message : "The request could not be completed.";
const displayRole = (name: string) => name.replace(/^Local (?:custom staff|staff) · /, "");
const statusText = (status: string) => status.toLowerCase().replaceAll("_", " ");
const date = (when: string) => new Date(when).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
const staffPath = "/api/v1/admin/staff";

function fields(values: FormData) {
  return {
    displayName: String(values.get("displayName")), department: String(values.get("department")),
    designation: String(values.get("designation")), phone: String(values.get("phone")),
  };
}

function StaffFields({ member }: { member?: Member }) {
  return <>
    <label>Full name<input name="displayName" defaultValue={member?.displayName || ""} minLength={2} maxLength={100} autoComplete="name" required /></label>
    <label>Department<input name="department" defaultValue={member?.department || ""} minLength={2} maxLength={80} required /></label>
    <label>Designation<input name="designation" defaultValue={member?.designation || ""} minLength={2} maxLength={80} required /></label>
    <label>Contact phone<input name="phone" defaultValue={member?.phone || ""} type="tel" autoComplete="tel" pattern="\+[1-9][0-9]{7,14}" placeholder="+91…" /></label>
  </>;
}

function StaffAccessBoundaries({ member }: { member?: Member }) {
  return <>
    <label>Access expiry (UTC)<input type="datetime-local" name="expiresAt" defaultValue={member?.expiresAt?.slice(0, 16) ?? ""} /></label>
    <label>Allowed source IPs or CIDRs<textarea name="allowedCidrs" rows={2} maxLength={720} defaultValue={member?.allowedCidrs?.join("\n") ?? ""}
      placeholder="127.0.0.1 or ::1" /></label>
    <label><input type="checkbox" name="requirePasskey" defaultChecked={member?.requirePasskey ?? false} /> Require a staff passkey at sign-in</label>
    <p>Enter one address or network per line. Leave the fields blank for no additional expiry or source restriction.</p>
  </>;
}

function bounds(values: FormData, member?: Member) {
  const expiresAt = String(values.get("expiresAt") ?? "");
  const oldDisplay = member?.expiresAt?.slice(0, 16) ?? "";
  return {
    expiresAt: member && expiresAt === oldDisplay ? member.expiresAt : expiresAt ? new Date(`${expiresAt}:00Z`).toISOString() : null,
    requirePasskey: values.has("requirePasskey"),
    allowedCidrs: String(values.get("allowedCidrs") ?? "").split(/\r?\n/).map(value => value.trim()).filter(Boolean),
  };
}

function StaffRoleSelect({ roles, member }: { roles: StaffRole[]; member?: Member }) {
  const initial = member ? (member.role.name.startsWith("Local custom staff · ") ? `custom:${member.role.id}` : displayRole(member.role.name)) : "Store Manager";
  return <label>Staff role<select name="role" defaultValue={initial} required>
    <optgroup label="Predefined roles">{Object.keys(staffPresets).map(name => <option key={name} value={name}>{name}</option>)}</optgroup>
    {roles.length > 0 && <optgroup label="Custom roles">{roles.map(role => <option key={role.id} value={`custom:${role.id}`}>{role.name}</option>)}</optgroup>}
  </select></label>;
}

function selectedRole(values: FormData) {
  const selection = String(values.get("role"));
  return selection.startsWith("custom:") ? { id: selection.slice(7) } : { preset: selection };
}

function StaffActivity({ value }: { value: Activity }) {
  return <>
    {!!value.rapidFailures && <p role="alert">{value.rapidFailures} unsuccessful sign-in attempts in the last 15 minutes.</p>}
    <details><summary>Sign-in history</summary>
      {value.signins.length ? <ul>{value.signins.map(item => <li key={item.id}><b>{statusText(item.kind)}</b> · {item.device} · {date(item.createdAt)}{item.user?.name && ` · ${item.user.name}`}</li>)}</ul> : <p>No sign-in events recorded.</p>}
    </details>
    <details><summary>Staff activity</summary>
      {value.activity.length ? <ul>{value.activity.map(item => <li key={item.id}>{item.action.replace(/[_.]/g, " ")} · {date(item.createdAt)}{item.user?.name && ` · ${item.user.name}`}</li>)}</ul> : <p>No activity recorded.</p>}
    </details>
  </>;
}

export function AdminStaffWorkspace() {
  const [directory, setDirectory] = useState<Directory>();
  const [roles, setRoles] = useState<StaffRole[]>([]);
  const [activity, setActivity] = useState<Activity>();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState("");
  const refresh = useCallback(async () => {
    try {
      const [people, customRoles, recent] = await Promise.all([
        commerceApi<Directory>(`${staffPath}/directory?${new URLSearchParams({ search, page: String(page) })}`),
        commerceApi<StaffRole[]>(`${staffPath}/roles`), commerceApi<Activity>(`${staffPath}/activity`),
      ]);
      setDirectory(people); setRoles(customRoles); setActivity(recent); setError("");
    } catch (failure) {
      if (failure instanceof CommerceApiError && failure.code === "LOCAL_STAFF_UNAVAILABLE") setUnavailable(true);
      else setError(errorMessage(failure));
    }
  }, [page, search]);
  useEffect(() => { if (localCampaignHost()) void refresh(); }, [refresh]);

  async function save(event: FormEvent<HTMLFormElement>, path: string, method: string,
    body: (values: FormData) => Record<string, unknown>, message: string, reset = false) {
    event.preventDefault();
    if (busy) return;
    const values = new FormData(event.currentTarget);
    const form = event.currentTarget;
    setBusy(true); setError("");
    try {
      await commerceApi(path, { method, body: JSON.stringify(body(values)) });
      await refresh();
      if (reset) form.reset();
      toast.success(message);
    } catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }
  if (!localCampaignHost() || unavailable) return null;
  return <section className="panel admin-commerce-evidence" aria-label="Staff access">
    <h2>Local staff access</h2>
    <p>Invite a separate Google account, assign permissions, or manage existing staff access.</p>
    {error && <p role="alert">{error}</p>}
    <details><summary>Invite staff</summary>
      <form onSubmit={event => void save(event, `${staffPath}/directory`, "POST", values => ({
        ...fields(values), ...bounds(values), email: values.get("email"), role: selectedRole(values), confirmed: values.has("confirm"),
      }), "Staff invitation saved", true)}>
        <StaffFields />
        <label>Google email<input type="email" name="email" maxLength={254} required /></label>
        <StaffRoleSelect roles={roles} />
        <StaffAccessBoundaries />
        <label><input type="checkbox" name="confirm" required /> Grant the selected role after this address signs in with Google</label>
        <button className="secondary" disabled={busy}>Save invitation</button>
      </form>
    </details>
    <AdminStaffImport onComplete={refresh} />
    <details><summary>Create a custom role</summary>
      <form onSubmit={event => void save(event, `${staffPath}/roles`, "POST", values => ({
        name: values.get("roleName"), permissions: values.getAll("permission"), confirmed: values.has("confirm"),
      }), "Custom role created", true)}>
        <label>Role name<input name="roleName" minLength={2} maxLength={70} required /></label>
        {Object.entries(staffPermissionGroups).map(([group, permissions]) => <fieldset key={group}><legend>{group}</legend>
          {permissions.map(permission => <label key={permission}><input type="checkbox" name="permission" value={permission} /> {permission.replace(":", " · ")}</label>)}
        </fieldset>)}
        <label><input type="checkbox" name="confirm" required /> Confirm the permissions for this role</label>
        <button className="secondary" disabled={busy}>Create role</button>
      </form>
    </details>
    {roles.length > 0 && <details><summary>Custom role IDs for CSV import</summary><ul>{roles.map(role => <li key={role.id}>{role.name} · <code>custom:{role.id}</code></li>)}</ul></details>}
    <label>Find staff<input value={search} maxLength={100} onChange={event => { setPage(1); setSearch(event.target.value); }} /></label>
    {directory?.members.map(member => <details key={member.id}><summary>{member.displayName} · {displayRole(member.role.name)} · {statusText(member.status)}</summary>
      <p>{member.email}{member.expiresAt && ` · Access expires ${date(member.expiresAt)}`}</p>
      {member.status !== "REMOVED" && <form key={member.revision} onSubmit={event => void save(event, `${staffPath}/directory/${member.id}`, "PATCH", values => ({
        ...fields(values), ...bounds(values, member), status: values.get("status"), role: selectedRole(values), revision: member.revision, confirmed: values.has("confirm"),
      }), "Staff record updated")}>
        <StaffFields member={member} />
        <StaffRoleSelect roles={roles} member={member} />
        <StaffAccessBoundaries member={member} />
        <label>Access<select name="status" defaultValue={member.status === "SUSPENDED" ? "SUSPENDED" : "ENABLED"}>
          <option value="ENABLED">Enabled</option><option value="SUSPENDED">Suspend</option><option value="REMOVED">Remove and clear profile</option>
        </select></label>
        <label><input type="checkbox" name="confirm" required /> Confirm the change to this staff record</label>
        <button className="secondary" disabled={busy}>Save changes</button>
      </form>}
      {member.status === "ACTIVE" && <AdminStaffLocations key={member.revision} memberId={member.id} />}
      {(member.status === "ACTIVE" || member.status === "INVITED") && <details><summary>Assign a task</summary><form onSubmit={event => void save(event, `${staffPath}/directory/${member.id}/tasks`, "POST", values => ({ title: values.get("title"), dueOn: values.get("dueOn"), orderNumber: values.get("orderNumber") }), "Task assigned", true)}>
        <label>Task<input name="title" minLength={2} maxLength={120} required /></label>
        <label>Due date<input type="date" name="dueOn" required /></label>
        <label>Order reference (optional)<input name="orderNumber" maxLength={40} /></label>
        <button className="secondary" disabled={busy}>Assign task</button>
      </form></details>}
    </details>)}
    {directory && directory.pages > 1 && <nav aria-label="Staff directory pages">
      <button type="button" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
      <span>Page {page} of {directory.pages}</span>
      <button type="button" disabled={page === directory.pages} onClick={() => setPage(page + 1)}>Next</button>
    </nav>}
    {activity && <StaffActivity value={activity} />}
  </section>;
}

export function PersonalStaffWorkspace({ onNameChange }: { onNameChange: (name: string) => void }) {
  const [record, setRecord] = useState<{ profile: Member; permissions: string[] }>();
  const [activity, setActivity] = useState<Activity>();
  const [photo, setPhoto] = useState<string | null>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [tasks, setTasks] = useState<Tasks>();
  const [taskBusy, setTaskBusy] = useState(false);
  const [completionCount, setCompletionCount] = useState(0);
  const refreshTasks = useCallback(async () => setTasks(await commerceApi<Tasks>("/api/v1/staff/tasks")), []);
  useEffect(() => {
    let active = true;
    void Promise.all([
      commerceApi<{ profile: Member; permissions: string[] }>("/api/v1/staff/me"),
      commerceApi<Activity>("/api/v1/staff/activity"),
    ]).then(([profile, recent]) => { if (active) { setRecord(profile); setActivity(recent); } }).catch(failure => { if (active) setError(errorMessage(failure)); });
    void refreshTasks().catch(failure => { if (active) setError(errorMessage(failure)); });
    return () => { active = false; };
  }, [refreshTasks]);
  return <section className="panel admin-commerce-evidence" aria-label="Staff profile">
    <h2>My staff profile</h2>
    {error && <p role="alert">{error}</p>}
    {record && <>
      <p>{record.profile.email} · {displayRole(record.profile.role.name)}{record.profile.expiresAt && ` · Access expires ${date(record.profile.expiresAt)}`}</p>
      <form key={record.profile.revision} onSubmit={async event => {
        event.preventDefault(); setBusy(true); setError("");
        const values = new FormData(event.currentTarget);
        try {
          const next = await commerceApi<typeof record>("/api/v1/staff/me", { method: "PATCH", body: JSON.stringify({ ...fields(values), photo, revision: record.profile.revision }) });
          setRecord(next); setPhoto(undefined); onNameChange(next.profile.displayName); toast.success("Staff profile updated");
        } catch (failure) { setError(errorMessage(failure)); }
        finally { setBusy(false); }
      }}>
        <StaffFields member={record.profile} />
        {(photo === undefined ? record.profile.photo : photo) && <img width={64} height={64} src={photo || record.profile.photo || undefined} alt="Staff profile" />}
        <label>Profile photo<input type="file" accept="image/jpeg,image/png,image/webp" onChange={event => {
          const file = event.currentTarget.files?.[0];
          if (!file) return;
          if (file.size > 500000 || !/^image\/(?:jpeg|png|webp)$/.test(file.type)) { setError("Choose a JPEG, PNG or WebP under 500 KB."); return; }
          const reader = new FileReader();
          reader.onload = () => { if (typeof reader.result === "string") setPhoto(reader.result); };
          reader.onerror = () => setError("The photo could not be opened.");
          reader.readAsDataURL(file);
        }} /></label>
        {(photo === undefined ? record.profile.photo : photo) && <button type="button" className="secondary" onClick={() => setPhoto(null)}>Remove photo</button>}
        <button className="secondary" disabled={busy}>Save profile</button>
      </form>
      <PersonalStaffLocations />
      <PersonalStaffAssignments permissions={record.permissions} refreshKey={completionCount} />
      <details><summary>Assigned permissions</summary><ul>{record.permissions.map(permission => <li key={permission}>{permission.replace(":", " · ")}</li>)}</ul></details>
    </>}
    {activity && <StaffActivity value={activity} />}
    {tasks && <section aria-label="Assigned tasks">
      <h3>Today's assigned tasks</h3>
      <p>{tasks.pending.filter(task => task.dueOn === tasks.today).length} due today · {tasks.pending.length} pending</p>
      {tasks.pending.length > 0 && <ul>{tasks.pending.map(task => <li key={task.id}>
        <b>{task.title}</b> · {task.dueOn <= tasks.today ? (task.dueOn === tasks.today ? "Due today" : "Overdue") : task.dueOn}
        {task.order && <span> · Order {task.order.number}</span>}
        <button type="button" className="secondary" disabled={taskBusy} onClick={async () => {
          setTaskBusy(true); setError("");
          try {
            await commerceApi(`/api/v1/staff/tasks/${task.id}`, { method: "PATCH" });
            await refreshTasks(); setCompletionCount(current => current + 1); toast.success("Task completed");
          } catch (failure) { setError(errorMessage(failure)); }
          finally { setTaskBusy(false); }
        }}>Mark complete</button>
      </li>)}</ul>}
      <details><summary>Completed tasks</summary>{tasks.completed.length ? <ul>{tasks.completed.map(task => <li key={task.id}>{task.title} · {date(task.completedAt!)}</li>)}</ul> : <p>No completed tasks yet.</p>}</details>
    </section>}
  </section>;
}
