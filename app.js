const STEPS = [
  { id: "setup", n: "1", title: "Environment Setup", sub: "Environment, base domain, AAP" },
  { id: "path", n: "2", title: "Git configuration", sub: "Repository and credentials" },
  { id: "platforms", n: "3", title: "Platform & Profiles", sub: "OpenShift, AAP, and RHEL" },
  { id: "configure", n: "4", title: "Configure Components", sub: "Full configuration forms" },
  { id: "review", n: "5", title: "Review & Generate", sub: "Validate settings and generate" },
  { id: "execution", n: "6", title: "Bootstrap Execution", sub: "Workflow progress and console" }
];

const TOOLS = [
  { id: "tools", title: "Automation & Tools" },
  { id: "history", title: "Run History" },
  { id: "docs", title: "Documentation" }
];

const PLATFORMS = [
  { id: "openshift", title: "OpenShift", description: "Operators and applications installed on an OpenShift cluster.", apps: ["aap", "acs", "acm", "bookstack", "cert_manager", "console", "devspaces", "dev_hub", "dirsrv", "eck", "gitops", "gitlab", "grafana", "kafka", "minio", "mtv", "netbox", "oadp", "ocp_compliance", "ocp_virtualization", "openshift", "pega", "quay", "rhbk", "zabbix"] },
  { id: "rhel", title: "Standalone / RHEL", description: "Services installed on RHEL hosts.", apps: ["rhel", "satellite", "idm", "aap", "dirsrv", "eck", "gitlab", "grafana", "kafka", "rhbk", "compliance", "stig", "rhel_system_roles"] },
  { id: "satellite", title: "Satellite", description: "Satellite server, content views, capsules, client registration, and dynamic inventory.", apps: ["satellite"] },
  { id: "patching", title: "Patching", description: "Host patching that uses Satellite and IdM.", apps: ["patching", "satellite", "idm"] },
  { id: "aws", title: "AWS", description: "Amazon Web Services tasks, including copying an EC2 AMI.", apps: ["ec2_ami_copy"] },
  { id: "provision", title: "Provisioning", description: "Create hosts as an AWS instance or an OpenShift Virtualization VM.", apps: ["aws_instance", "openshift_virt"] }
];

const PROFILES = {
  openshift: {
    Core: [],
    "Platform Essentials": ["cert_manager", "rhbk", "grafana", "oadp"],
    DevSecOps: ["cert_manager", "rhbk", "acs", "grafana", "devspaces", "dev_hub", "gitops", "quay"],
    Virtualization: ["ocp_virtualization", "oadp", "grafana"],
    Compliance: ["ocp_compliance", "acs"],
    "Full Platform": ["cert_manager", "rhbk", "grafana", "oadp", "acs", "devspaces", "dev_hub", "gitops", "quay", "ocp_virtualization", "acm", "ocp_compliance"]
  },
  rhel: {
    AAP: ["rhel", "aap"],
    Satellite: ["rhel", "satellite"],
    "Identity / IdM": ["rhel", "idm"],
    Monitoring: ["rhel", "grafana"],
    Patching: ["rhel", "satellite", "idm"],
    "STIG / Compliance": ["rhel", "compliance", "stig"],
    "Full Platform": ["rhel", "aap", "satellite", "idm", "grafana", "compliance", "stig"]
  },
  satellite: {
    Server: ["satellite"],
    "Client Satellite Registration": ["satellite"],
    "Content view": ["satellite"],
    Capsule: ["satellite"],
    "Dynamic inventory": ["satellite"],
    "OIDC / Keycloak": ["satellite"],
    "Full Satellite": ["satellite"]
  }
};

const LABELS = {
  aap: "AAP", acs: "ACS", acm: "ACM", bookstack: "BookStack", cert_manager: "cert-manager",
  console: "Console", devspaces: "Dev Spaces", dev_hub: "Dev Hub", dirsrv: "Directory Server",
  eck: "ECK", gitops: "GitOps", gitlab: "GitLab", grafana: "Grafana", kafka: "Kafka",
  minio: "MinIO", mtv: "Migration Toolkit for Virtualization (MTV)", netbox: "NetBox",
  oadp: "OADP", ocp_compliance: "OpenShift Compliance Operator",
  ocp_virtualization: "OpenShift Virtualization", openshift: "OpenShift", pega: "Pega",
  quay: "Quay", rhbk: "RHBK (Keycloak)", zabbix: "Zabbix", rhel: "RHEL", satellite: "Satellite",
  idm: "IdM", compliance: "Compliance", stig: "STIG Hardening", rhel_system_roles: "RHEL System Roles",
  patching: "Patching", ec2_ami_copy: "EC2 AMI Copy", aws_instance: "AWS Instance",
  openshift_virt: "OpenShift Virt VM", elastic: "Elastic", jira: "Jira",
  admin_htpasswd: "Admin HTPasswd", console_banner: "Console Banner",
  ldap_auth: "Configure LDAP in OpenShift",
  oauth_rhbk: "Configure OAuth/RHBK (Keycloak) in OpenShift",
  storage_class: "Storage class", integrated_image_registry: "Integrated Image Registry",
  discover_routes_print: "Discover Routes and Print", alternate_routes: "Alternate Routes",
  update_pull_secret: "Update Pull Secret", update_default_ingress: "Default Ingress Cert",
  idm_acme: "IdM ACME", aws_pca: "AWS PCA", custom: "Custom cert", oidc: "OIDC Auth",
  saml: "SAML SSO", install: "Install", standalone: "Standalone (RHEL VM install)",
  datasources: "Datasources", folders: "Folders", dashboards: "Dashboards", alerts: "Alerts",
  alternate_route: "Alternate Route", email: "Email / SMTP", realm: "Realm", client: "Client",
  idp: "IDP", federation: "Federation", group_mapper: "Group Mapper",
  client_scopes: "Client Scopes", client_mappers: "Client Mappers",
  acs_report: "RHACS vulnerability reports",
  satellite_server_install: "Satellite Server Install",
  satellite_client_tools: "Client Satellite Registration",
  satellite_content_view: "Satellite Content View",
  satellite_capsule_install: "Satellite Capsule Install",
  satellite_dynamic_inventory: "Satellite Dynamic Inventory",
  satellite_oidc: "Keycloak / OIDC",
  idm_server_install: "IDM Server Install", idm_replica_install: "IDM Replica Install",
  idm_client_tools: "IDM Client Tools", idm_dns_install: "Install DNS",
  idm_ad_trust_install: "Install AD Trust", idm_cert_install: "Install Certificate Services",
  idm_custom_cert: "Use Custom Certificate", mfa: "MFA",
  pci_dss: "PCI-DSS", nist_800_53: "NIST 800-53", cis: "CIS",
  rhel_8_stig: "RHEL 8 STIG", rhel_9_stig: "RHEL 9 STIG"
};

const OPTIONS = {
  openshift: ["admin_htpasswd", "console_banner", "ldap_auth", "oauth_rhbk", "storage_class", "integrated_image_registry", "discover_routes_print", "alternate_routes", "update_pull_secret", "update_default_ingress"],
  cert_manager: ["idm_acme", "aws_pca", "custom"],
  grafana: ["install", "standalone", "datasources", "folders", "dashboards", "alerts", "alternate_route", "email", "oidc"],
  quay: ["oidc", "minio"],
  minio: ["oidc"],
  dev_hub: ["oidc"],
  bookstack: ["oidc"],
  netbox: ["oidc"],
  zabbix: ["saml"],
  gitlab: ["standalone"],
  rhbk: ["install", "standalone", "realm", "client", "idp", "federation", "group_mapper", "client_scopes", "client_mappers"],
  acs: ["acs_report"],
  satellite: ["satellite_server_install", "satellite_client_tools", "satellite_content_view", "satellite_capsule_install", "satellite_dynamic_inventory", "satellite_oidc"],
  idm: ["idm_server_install", "idm_replica_install", "idm_client_tools", "idm_dns_install", "idm_ad_trust_install", "idm_cert_install", "idm_custom_cert", "mfa"],
  rhel: ["compliance", "stig"],
  compliance: ["pci_dss", "nist_800_53", "cis", "stig"],
  stig: ["rhel_8_stig", "rhel_9_stig"]
};

const EXTRA = ["grafana", "rhbk", "satellite", "idm", "kafka", "gitlab", "pega", "elastic", "jira", "bookstack", "netbox", "zabbix", "compliance", "stig"];

const AAP_FIELDS = {
  General: [
    ["Controller hostname", "text", ""],
    ["Organization", "text", ""],
    ["Project", "text", ""],
    ["OAuth token", "password", ""]
  ],
  "Install AAP": [
    ["AAP version", "select", ["2.4", "2.5", "2.6", "2.7"]],
    ["Namespace", "text", ""],
    ["Target", "select", ["OpenShift", "RHEL"]]
  ],
  License: [["License manifest", "text", ""]],
  Hub: [
    ["Hub hostname", "text", ""],
    ["Publish ADO collection", "check", ""],
    ["Push execution environment", "check", ""]
  ],
  "AAP tools": [["Dedicated Hub Postgres", "check", ""]],
  Galaxy: [["Galaxy credential name", "text", ""]],
  "Add authentication": [["Method", "select", ["htpasswd", "LDAP", "OIDC"]]],
  Onboard: [["Tenant organization", "text", ""]],
  Credentials: [["Credential name", "text", ""]]
};

const DEBUG_TABS = {
  logs: ["Logs", "Ansible stdout for this run."],
  events: ["Events", "Timeline from the preflight server. Not OpenShift pod events."],
  summary: ["Summary", "Clone path, preflight file, components, and exit code."],
  preflight: ["Preflight JSON", "Normalized JSON passed as -e preflight_json. Secrets redacted."],
  extraVars: ["Extra Vars", "Derived flags. The real -e list is in Logs."],
  tree: ["Repo Tree", "Bootstrap clone on the pod."],
  configs: ["Generated Configs", "Controller, job template, workflow, and group_vars files."],
  runtime: ["Runtime", "Image, pod hostname, and collection paths."],
  terminal: ["Pod Terminal", "Interactive shell. Reconnect restores the session. No shell is attached here."]
};

const STAGES = [
  { id: "validate", name: "Validate environment", status: "done" },
  { id: "generate", name: "Generate automation", status: "done" },
  { id: "keycloak", name: "Configure Keycloak", status: "running" },
  { id: "oauth", name: "Configure OpenShift OAuth", status: "pending" }
];

const LOGS = [
  { stage: "validate", cls: "task", text: "TASK [Validate environment]" },
  { stage: "validate", cls: "ok", text: "ok: [localhost]" },
  { stage: "generate", cls: "task", text: "TASK [Generate automation]" },
  { stage: "generate", cls: "changed", text: "changed: [localhost]" },
  { stage: "keycloak", cls: "task", text: "TASK [ADO | Deploy RHBK Client]" },
  { stage: "keycloak", cls: "ok", text: "ok: Resolve configuration" },
  { stage: "keycloak", cls: "changed", text: "changed: Create or update client" },
  { stage: "keycloak", cls: "running", text: "Running..." }
];

const NEXT_LINES = [
  { stage: "keycloak", cls: "ok", text: "ok: [localhost]", mark: "done" },
  { stage: "oauth", cls: "task", text: "TASK [ADO | Configure OpenShift OAuth]", mark: "running" },
  { stage: "oauth", cls: "changed", text: "changed: Apply identity provider", mark: "done" }
];

const $ = (id) => document.getElementById(id);
const labelOf = (id) => LABELS[id] || id;

const AAP_LABELS = {
  have: "Yes — I already have AAP",
  install: "Yes — I need to install AAP",
  none: "No — I will not use AAP"
};

const MANAGE = [
  { id: "openshift", title: "OpenShift", note: "API, token, TLS, apps domain, and a profile." },
  { id: "rhel", title: "RHEL", note: "Standalone RHEL. The profile chooses which components step 4 offers." },
  { id: "aap", title: "AAP", note: "Organizations, credentials, and authentication. This is not the install." },
  { id: "satellite", title: "Satellite", note: "In the current registry. The profile selects Satellite operations." },
  { id: "patching", title: "Patching", note: "In the current registry. Uses Satellite and IdM." },
  { id: "aws", title: "AWS", note: "In the current registry. Includes copying an EC2 AMI." },
  { id: "provision", title: "Provisioning", note: "In the current registry. An AWS instance or an OpenShift Virt VM." }
];

const state = {
  section: "setup",
  visited: new Set(["setup"]),
  aapChoice: "have",
  installOpenShift: false,
  aapVersion: "2.7",
  notices: [],
  platforms: { openshift: true, rhel: false, aap: true, satellite: false, patching: false, aws: false, provision: false },
  profiles: {},
  apps: { openshift: ["openshift", "rhbk"], rhel: [], satellite: [], patching: [], aws: [], provision: [] },
  options: { openshift: ["oauth_rhbk"], rhbk: ["client"] },
  configTab: {},
  aapTab: "License",
  aapFields: {},
  form: {
    env: "dev",
    domain: "dev.rhlab",
    extraEnvs: "prod",
    groupVars: false,
    gitScm: "GitLab",
    gitBranch: "main",
    gitUrl: "",
    gitUser: "",
    gitToken: "",
    vaultPass: "",
    gitAutopush: false,
    gitSkipTls: false,
    aapHost: "",
    aapOrg: "",
    aapProject: "",
    aapToken: "",
    aapNamespace: "",
    aapAdminPass: "",
    installTarget: "openshift",
    ocpHost: "https://api.ocp-dev.dev.rhlab:6443",
    ocpToken: "",
    ocpSkipTls: true,
    appsDomain: "apps.ocp-dev.dev.rhlab",
    clusterName: "",
    ocpVersion: "4.18",
    topology: "ha",
    pullSecret: "",
    sshPub: "",
    machineCidr: "",
    clusterCidr: "10.128.0.0/14",
    serviceCidr: "172.30.0.0/16",
    apiVip: "",
    ingressVip: "",
    deployMode: "disconnected",
    rhelHostname: "",
    dbHostname: "",
    containerized: true,
    sshUser: "",
    sshPass: "",
    sshKey: "",
    bundleDir: "",
    bundleFile: "",
    gatewayCert: "",
    gatewayKey: ""
  },
  mode: "split",
  font: 13,
  stage: null,
  raw: false,
  debug: "logs",
  lines: LOGS.map((line) => ({ ...line })),
  hiddenUntil: 0,
  cursor: 0,
  running: true,
  kc: { host: "keycloak.apps.ocp-dev.dev.rhlab", realm: "rhlab", client: "OpenshiftDev" }
};

function toast(message) {
  const node = $("toast");
  node.textContent = message;
  node.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => node.classList.remove("show"), 2800);
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));
}

function setNotice(key, text) {
  state.notices = state.notices.filter((item) => item.key !== key);
  if (text) state.notices.push({ key, text });
}

function noticeHtml() {
  return state.notices.map((item) => `<div class="banner lock">${esc(item.text)}</div>`).join("");
}

function setupCopy() {
  if (state.aapChoice === "install") {
    return {
      title: "AAP Installation",
      sub: "Install form, environment, and Git",
      lede: "The install form from Preflight Init, plus the environment, Git, and credentials that install still needs."
    };
  }
  if (state.aapChoice === "none") {
    return {
      title: "Environment & Git",
      sub: "Local automation settings",
      lede: "Environment, group_vars, and Git. Controller connection is left out of generate."
    };
  }
  return {
    title: "Environment & Git",
    sub: "Connection, surveys, and credentials",
    lede: "Environment, group_vars, Git, vault password, and the connection to AAP you already have."
  };
}

function readBind(el) {
  if (el.dataset.bind === "aapVersion") {
    state.aapVersion = el.value;
    if ($("aap-version")) $("aap-version").value = el.value;
    return;
  }
  const key = el.dataset.bind;
  if (el.type === "checkbox") state.form[key] = el.checked;
  else if (el.type === "radio") { if (el.checked) state.form[key] = el.value; }
  else state.form[key] = el.value;
}

function captureKc() {
  const host = $("kc-host") || $("kc-host-2");
  const realm = $("kc-realm") || $("kc-realm-2");
  const client = $("kc-client") || $("kc-client-2");
  if (host) state.kc.host = host.value;
  if (realm) state.kc.realm = realm.value;
  if (client) state.kc.client = client.value;
}

function captureActive() {
  const choice = document.querySelector("input[name='aap-choice']:checked");
  if (choice) state.aapChoice = choice.value;
  if ($("aap-version")) state.aapVersion = $("aap-version").value;
  document.querySelectorAll(".view.active [data-bind]").forEach(readBind);
  document.querySelectorAll(".view.active [data-aap-field]").forEach((el) => {
    state.aapFields[el.dataset.aapField] = el.type === "checkbox" ? el.checked : el.value;
  });
  captureKc();
}

function textField(label, key, hint) {
  return `<label class="field">${label}<input class="field" data-bind="${key}" value="${esc(state.form[key] || "")}">${hint ? `<span class="hint">${hint}</span>` : ""}</label>`;
}

function secretField(label, key, hint) {
  return `<label class="field">${label}<span class="secret-row"><input class="field" type="password" data-bind="${key}" value="${esc(state.form[key] || "")}"><button class="tool-btn secret-toggle" type="button">Show</button></span>${hint ? `<span class="hint">${hint}</span>` : ""}</label>`;
}

function checkField(label, key) {
  return `<p class="check-line"><label><input type="checkbox" data-bind="${key}" ${state.form[key] ? "checked" : ""}> ${label}</label></p>`;
}

function selectField(label, key, options) {
  const current = state.form[key];
  return `<label class="field">${label}<select class="field" data-bind="${key}">${options.map((item) => `<option ${item === current ? "selected" : ""}>${esc(item)}</option>`).join("")}</select></label>`;
}

function areaField(label, key, hint) {
  return `<label class="field">${label}<textarea class="field" rows="3" data-bind="${key}">${esc(state.form[key] || "")}</textarea>${hint ? `<span class="hint">${hint}</span>` : ""}</label>`;
}

function versionField() {
  return `<label class="field">AAP version<select class="field" data-bind="aapVersion">${["2.5", "2.6", "2.7"].map((item) => `<option ${state.aapVersion === item ? "selected" : ""}>${item}</option>`).join("")}</select><span class="hint">Same choice as Environment Setup.</span></label>`;
}

function envGitBlock() {
  return `<h3>Environment</h3>
    <div class="grid-2">
      ${textField("Environment type *", "env")}
      ${textField("Base infrastructure domain *", "domain")}
      ${textField("Additional environments", "extraEnvs", "Survey choices for Controller job templates. The primary environment is always included.")}
    </div>
    ${checkField("Create group_vars for selected environments", "groupVars")}
    <h3>Git</h3>
    <div class="grid-2">
      ${selectField("SCM tool", "gitScm", ["GitLab", "GitHub"])}
      ${textField("Branch", "gitBranch")}
      ${textField("Project Git source URL", "gitUrl")}
      ${textField("Git username", "gitUser")}
      ${secretField("Git token", "gitToken")}
      ${secretField("Vault password", "vaultPass", "Required for every bootstrap run. Not kept in a download.")}
    </div>
    ${checkField("Auto-push generated repo", "gitAutopush")}
    ${checkField("Skip Git TLS verify", "gitSkipTls")}`;
}

function installBlock() {
  const rhel = state.form.installTarget === "rhel";
  const openshiftFields = `<div class="banner lock">The AAP operator must already be in the cluster catalog. Install AAP does not add that catalog source. One operator version runs per cluster, so 2.6 and 2.7 cannot be installed side by side.</div>
    <div class="grid-2">
      ${textField("OpenShift API host", "ocpHost")}
      ${secretField("OpenShift API token", "ocpToken")}
      ${textField("Namespace", "aapNamespace")}
      ${secretField("Admin password", "aapAdminPass", "Becomes the AAP admin account created by setup.")}
    </div>
    ${checkField("Skip TLS certificate verification", "ocpSkipTls")}
    <p class="hint">This install does not select OpenShift as a component. Platform and component steps stay closed on an install.</p>`;
  const rhelFields = `<p class="hint">Installs AAP on a RHEL host with infra.aap_utilities. The hostname is the SSH target, not the AAP route. OpenShift API is not required.</p>
    <div class="grid-2">
      ${textField("RHEL / VM hostname", "rhelHostname")}
      ${textField("Database hostname (optional)", "dbHostname", "Defaults to the RHEL / VM hostname when empty.")}
      ${textField("SSH user", "sshUser")}
      ${secretField("SSH password", "sshPass", "Used to SSH when no private key is set, and as the become password when set.")}
      ${textField("Bundle directory on the VM", "bundleDir", "Leave empty for /var/tmp.")}
      ${textField("Local bundle file on the VM", "bundleFile", "When set, the portal download is skipped.")}
      ${textField("Gateway TLS cert path", "gatewayCert")}
      ${textField("Gateway TLS key path", "gatewayKey")}
      ${secretField("Admin password", "aapAdminPass", "Becomes the AAP admin account created by setup.")}
    </div>
    ${areaField("SSH private key", "sshKey", "Optional. When set, this key is used to SSH instead of the password.")}
    ${checkField("Containerized setup (recommended)", "containerized")}`;
  return `<h3>Install AAP</h3>
    <p class="check-line"><label><input type="radio" name="install-target" data-bind="installTarget" value="openshift" ${rhel ? "" : "checked"}> OpenShift</label></p>
    <p class="check-line"><label><input type="radio" name="install-target" data-bind="installTarget" value="rhel" ${rhel ? "checked" : ""}> Standalone (RHEL)</label></p>
    ${versionField()}
    ${rhel ? rhelFields : openshiftFields}`;
}

function connectionBlock() {
  return `<h3>AAP connection</h3>
    <p class="hint">Target version ${esc(state.aapVersion)} comes from Environment Setup.</p>
    <div class="grid-2">
      ${textField("Controller hostname", "aapHost")}
      ${textField("Organization", "aapOrg")}
      ${textField("Project", "aapProject")}
      ${secretField("OAuth token", "aapToken")}
    </div>`;
}

function availableApps(id) {
  const platform = PLATFORMS.find((item) => item.id === id);
  if (!platform) return [];
  const profile = state.profiles[id];
  if (profile && profile !== "Custom" && PROFILES[id] && PROFILES[id][profile]) return PROFILES[id][profile];
  return platform.apps;
}

function activeSelections() {
  const rows = [];
  PLATFORMS.forEach((platform) => {
    if (!state.platforms[platform.id]) return;
    const available = new Set(availableApps(platform.id));
    (state.apps[platform.id] || []).forEach((id) => {
      if (available.has(id)) rows.push({ platform: platform.id, id });
    });
  });
  return rows;
}

function selectedApps() {
  return [...new Set(activeSelections().map((row) => row.id))];
}

function ready(id) {
  if (id === "decision") return Boolean(state.aapChoice);
  if (id === "setup") return Boolean((state.form.env || "").trim() && (state.form.domain || "").trim());
  if (id === "platforms") return Object.values(state.platforms).some(Boolean);
  if (id === "components") return activeSelections().length > 0 || (state.platforms.aap && state.aapChoice !== "none");
  if (id === "execution") return !state.running && state.cursor >= NEXT_LINES.length;
  return false;
}

function stepDone(id) {
  return state.visited.has(id) && id !== state.section;
}

function pathCopy() {
  const installAap = state.aapChoice === "install";
  const installOcp = state.installOpenShift;
  if (installAap && installOcp) {
    return { title: "Install AAP and OpenShift", sub: "Both install forms", lede: "The AAP install form and the OpenShift install form." };
  }
  if (installAap) {
    return { title: "Automation Platform", sub: "AAP install form", lede: "Install Ansible Automation Platform." };
  }
  if (installOcp) {
    return { title: "OpenShift Install", sub: "OpenShift install form and Git", lede: "OpenShift install form, then Git. Already having AAP, or not using AAP, still keeps Git on this step." };
  }
  return { title: "Git configuration", sub: "Repository and credentials", lede: "Repository, branch, token, and vault password." };
}

function installOnly() {
  return state.aapChoice === "install" || state.installOpenShift;
}

function renderNav() {
  const locked = installOnly();
  const steps = STEPS.map((step) => {
    const view = step.id === "path" ? { ...step, ...pathCopy() } : step;
    const skip = locked && (step.id === "platforms" || step.id === "configure");
    const current = state.section === step.id;
    const done = stepDone(step.id) && !skip;
    return `<button class="step-btn${done ? " done" : ""}${skip ? " locked" : ""}" type="button" data-nav="${step.id}" ${current ? 'aria-current="page"' : ""} ${skip ? "disabled" : ""}>
      <span class="step-num">${done ? "✓" : step.n}</span>
      <span class="step-copy"><strong>${view.title}</strong><span>${view.sub}</span></span>
    </button>`;
  }).join("");
  const tools = TOOLS.map((tool) =>
    `<button class="tool-link" type="button" data-nav="${tool.id}" ${state.section === tool.id ? 'aria-current="page"' : ""}>${tool.title}</button>`
  ).join("");
  $("sidebar").innerHTML = `<div class="nav-label">GET STARTED</div>${steps}<div class="nav-label">TOOLS & SUPPORT</div>${tools}`;
  const pathNext = document.querySelector('[data-view="path"] .step-foot .primary');
  const reviewPrev = document.querySelector('[data-view="review"] .step-foot .tool-btn');
  if (pathNext) pathNext.dataset.next = locked ? "review" : "platforms";
  if (reviewPrev) reviewPrev.dataset.next = locked ? "path" : "configure";
}

function setSection(name) {
  captureActive();
  if (installOnly() && (name === "platforms" || name === "configure")) return;
  if (!document.querySelector(`[data-view="${name}"]`)) return;
  state.section = name;
  state.visited.add(name);
  document.body.dataset.section = name;
  document.querySelectorAll(".view").forEach((view) => view.classList.toggle("active", view.dataset.view === name));
  if (name === "setup") renderEnvironment();
  if (name === "path") renderPath();
  if (name === "platforms") renderPlatforms();
  if (name === "configure") renderComponents();
  if (name === "review") renderReview();
  if (name === "tools") renderPlaybooks();
  renderNav();
}

function renderSetup() {
  const copy = setupCopy();
  $("setup-title").textContent = copy.title;
  $("setup-lede").textContent = copy.lede;
  let body = noticeHtml();
  if (state.aapChoice === "install") body += installBlock() + envGitBlock();
  else if (state.aapChoice === "none") {
    body += `<div class="banner">Controller hostname, token, and AAP credentials are left out of generate. Git, group_vars, and the vault password still apply.</div>` + envGitBlock();
  } else body += envGitBlock() + connectionBlock();
  $("setup-mount").innerHTML = body;
}

function syncVersion() {
  const block = $("version-block");
  if (block) block.hidden = state.aapChoice === "none";
}

function renderEnvironment() {
  if (!$("setup-mount")) return;
  $("setup-mount").innerHTML = `${noticeHtml()}
    <div class="grid-2">
      ${textField("Environment", "env")}
      ${textField("Base domain", "domain")}
    </div>`;
}

function gitBlock() {
  const note = state.aapChoice === "none"
    ? `<div class="banner">Controller connection is left out. Git and the vault password still apply.</div>`
    : "";
  return `${note}
    <h3>Git</h3>
    <div class="grid-2">
      ${selectField("SCM tool", "gitScm", ["GitLab", "GitHub"])}
      ${textField("Branch", "gitBranch")}
      ${textField("Project Git source URL", "gitUrl")}
      ${textField("Git username", "gitUser")}
      ${secretField("Git token", "gitToken")}
      ${secretField("Vault password", "vaultPass", "Required for every bootstrap run. Not kept in a download.")}
    </div>
    ${checkField("Auto-push generated repo", "gitAutopush")}
    ${checkField("Skip Git TLS verify", "gitSkipTls")}`;
}

function openshiftInstallBlock() {
  return `<h3>OpenShift install</h3>
    <p class="hint">Same cluster fields as the OpenShift agent install form. Node rows, YAML preview, and ISO or PXE actions stay on the live OpenShift Tools page.</p>
    <div class="grid-2">
      ${textField("Cluster name", "clusterName")}
      ${textField("Base domain", "domain", "Same base domain as Environment Setup.")}
      ${selectField("OpenShift version", "ocpVersion", ["4.18", "4.19", "4.20", "4.21", "4.22"])}
      <label class="field">Topology<select class="field" data-bind="topology"><option value="ha" ${state.form.topology === "sno" ? "" : "selected"}>Highly Available</option><option value="sno" ${state.form.topology === "sno" ? "selected" : ""}>Single Node OpenShift</option></select></label>
      ${textField("Machine network CIDR", "machineCidr")}
      ${textField("Cluster network CIDR", "clusterCidr")}
      ${textField("Service network CIDR", "serviceCidr")}
      ${textField("API VIP", "apiVip")}
      ${textField("Ingress VIP", "ingressVip")}
    </div>
    ${areaField("Pull secret", "pullSecret")}
    ${areaField("SSH public key", "sshPub")}`;
}

function renderPath() {
  if (!$("path-mount")) return;
  const copy = pathCopy();
  if ($("path-title")) $("path-title").textContent = copy.title;
  if ($("path-lede")) $("path-lede").textContent = copy.lede;
  let body = noticeHtml();
  if (state.aapChoice === "install") body += installBlock();
  if (state.installOpenShift) body += openshiftInstallBlock();
  if (state.aapChoice !== "install") body += gitBlock();
  $("path-mount").innerHTML = body;
}

function renderComponentPick() {
  const mount = $("select-components");
  if (!mount) return;
  const platforms = PLATFORMS.filter((platform) => state.platforms[platform.id]);
  if (!platforms.length) {
    mount.innerHTML = `<p class="hint">Select a platform above. Its components show up here.</p>`;
    return;
  }
  mount.innerHTML = platforms.map((platform) => {
    const boxes = availableApps(platform.id).map((app) =>
      `<label><input type="checkbox" data-comp="${app}" data-comp-platform="${platform.id}" ${(state.apps[platform.id] || []).includes(app) ? "checked" : ""}> ${labelOf(app)}</label>`
    ).join("");
    return `<article class="platform-box"><h3>${platform.title} components</h3><div class="check-grid">${boxes}</div></article>`;
  }).join("");
}

function profileSelect(id) {
  const profiles = PROFILES[id];
  if (!profiles) return "";
  const current = state.profiles[id] || "Custom";
  return `<label class="field">Profile<select class="field" data-profile="${id}">
      <option ${current === "Custom" ? "selected" : ""}>Custom</option>
      ${Object.keys(profiles).map((name) => `<option ${current === name ? "selected" : ""}>${esc(name)}</option>`).join("")}
    </select><span class="hint">This profile decides which components are offered in Configure Components. Other saved components stay filled and are left out.</span></label>`;
}

function manageFields(tab) {
  return `<div class="grid-2">${AAP_FIELDS[tab].map(([name, type, value]) => {
    const key = `${tab}:${name}`;
    const current = state.aapFields[key];
    if (type === "check") {
      return `<p class="check-line"><label><input type="checkbox" data-aap-field="${esc(key)}" ${current ? "checked" : ""}> ${esc(name)}</label></p>`;
    }
    if (type === "select") {
      const selected = current || value[0];
      return `<label class="field">${esc(name)}<select class="field" data-aap-field="${esc(key)}">${value.map((item) => `<option ${item === selected ? "selected" : ""}>${esc(item)}</option>`).join("")}</select></label>`;
    }
    if (type === "password") return secretField(name, key);
    return `<label class="field">${esc(name)}<input class="field" data-aap-field="${esc(key)}" value="${esc(current || "")}"></label>`;
  }).join("")}</div>`;
}

function aapManageBlock() {
  let text = "Configure organizations, credentials, authentication, Hub, and Galaxy. Installing AAP is a separate choice and can stay selected.";
  let cls = "banner";
  if (state.aapChoice === "have") text = "Controller hostname, organization, project, and token for the AAP you already have.";
  if (state.aapChoice === "install") text = "Installation was step 2. These fields configure that AAP: organizations, credentials, and authentication.";
  if (state.aapChoice === "none") {
    text = "Step 1 leaves AAP out of generate. These entries stay saved if you include AAP again.";
    cls = "banner lock";
  }
  const tabs = Object.keys(AAP_FIELDS).filter((name) => name !== "Install AAP");
  if (!tabs.includes(state.aapTab)) state.aapTab = tabs[0];
  const buttons = tabs.map((name) => `<button type="button" data-aap="${esc(name)}" aria-pressed="${name === state.aapTab}">${esc(name)}</button>`).join("");
  const body = state.aapTab === "General"
    ? `<div class="grid-2">${textField("Controller hostname", "aapHost")}${textField("Organization", "aapOrg")}${textField("Project", "aapProject")}${secretField("OAuth token", "aapToken")}</div>`
    : manageFields(state.aapTab);
  return `<article class="platform-box"><h3>AAP</h3><div class="${cls}">${text}</div><div class="subtabs">${buttons}</div>${body}</article>`;
}

function openshiftConnection() {
  const shared = state.aapChoice === "install" && state.form.installTarget !== "rhel"
    ? "API host, token, and TLS are the same values collected for the AAP install."
    : "API, token, TLS, and apps domain for this cluster.";
  return `<article class="platform-box"><h3>OpenShift</h3><p class="hint">${shared}</p>
    <div class="grid-2">
      ${textField("OpenShift API host", "ocpHost")}
      ${secretField("OpenShift API token", "ocpToken")}
      ${textField("Apps domain", "appsDomain", "Routed hostnames fill as &lt;prefix&gt;.&lt;apps domain&gt; and stay editable.")}
    </div>
    ${checkField("Skip TLS certificate verification", "ocpSkipTls")}
    <p class="check-line"><label><input type="radio" name="deploy-mode" data-bind="deployMode" value="disconnected" ${state.form.deployMode === "connected" ? "" : "checked"}> Disconnected</label>
      <label><input type="radio" name="deploy-mode" data-bind="deployMode" value="connected" ${state.form.deployMode === "connected" ? "checked" : ""}> Connected</label></p>
    ${profileSelect("openshift")}
  </article>`;
}

function renderPlatforms() {
  const primary = ["openshift", "rhel", "aap"];
  const boxes = (ids) => ids.map((id) => {
    const item = MANAGE.find((entry) => entry.id === id);
    return `<label><input type="checkbox" data-platform="${id}" ${state.platforms[id] ? "checked" : ""}> ${item.title}</label>`;
  }).join("");
  const detail = MANAGE.filter((item) => state.platforms[item.id]).map((item) => {
    if (item.id === "openshift") return openshiftConnection();
    if (item.id === "aap") return aapManageBlock();
    const platform = PLATFORMS.find((entry) => entry.id === item.id);
    return `<article class="platform-box"><h3>${item.title}</h3><p class="hint">${platform ? platform.description : item.note}</p>${profileSelect(item.id)}</article>`;
  }).join("");
  $("platform-mount").innerHTML = `${noticeHtml()}
    <div class="platform-box">
      <h3>Select the platforms ADO will manage</h3>
      <p class="hint">Select a platform and its form opens here. AAP appears when step 1 is already using AAP or installing it.</p>
      <div class="check-grid">${boxes(primary)}</div>
      <p class="hint" style="margin-top:12px">Also in the current Preflight registry</p>
      <div class="check-grid">${boxes(["satellite", "patching", "aws", "provision"])}</div>
    </div>
    ${detail}`;
}

function optionFields(app, option) {
  if (app === "openshift" && option === "oauth_rhbk") {
    return `<div class="grid-2">
      <label class="field">Keycloak hostname<input class="field" id="kc-host" value="${esc(state.kc.host)}"></label>
      <label class="field">Realm<input class="field" id="kc-realm" value="${esc(state.kc.realm)}"></label>
      <label class="field">Client ID<input class="field" id="kc-client" value="${esc(state.kc.client)}"></label>
      <label class="field">Console login button<input class="field" value="Log in with Keycloak"></label>
    </div><p class="hint">OpenShift OAuth reads this hostname and realm. The RHBK client uses the same values.</p>`;
  }
  if (app === "rhbk" && option === "client") {
    return `<div class="grid-2">
      <label class="field">Hostname<input class="field" id="kc-host-2" value="${esc(state.kc.host)}"></label>
      <label class="field">Realm<input class="field" id="kc-realm-2" value="${esc(state.kc.realm)}"></label>
      <label class="field">Client ID<input class="field" id="kc-client-2" value="${esc(state.kc.client)}"></label>
      <label class="field">Client name<input class="field" value="${esc(state.kc.client)}"></label>
      <label class="field">Redirect URIs<input class="field" value=""></label>
      <label class="field">Web origins<input class="field" value=""></label>
    </div>`;
  }
  if (app === "rhbk" && option === "realm") return `<label class="field">Realm name<input class="field" value="${esc(state.kc.realm)}"></label>`;
  if (app === "rhbk" && (option === "install" || option === "standalone")) {
    return `<div class="grid-2">
      <label class="field">Hostname<input class="field" value="${esc(state.kc.host)}"></label>
      <label class="field">Admin user<input class="field" value="admin"></label>
      <label class="field">Admin password<span class="secret-row"><input class="field" type="password"><button class="tool-btn secret-toggle" type="button">Show</button></span></label>
    </div>`;
  }
  if (app === "grafana" && option === "install") {
    return `<label class="field">Hostname<input class="field" value=""></label><label class="field">Admin password<span class="secret-row"><input class="field" type="password"><button class="tool-btn secret-toggle" type="button">Show</button></span></label>`;
  }
  if (option === "oidc") {
    return `<p class="hint">Client ID uses the RHBK client <strong>${esc(state.kc.client)}</strong> on ${esc(state.kc.host)}, realm ${esc(state.kc.realm)}, when that client is selected.</p>
      <label class="field">Client ID<input class="field" value="${esc(state.kc.client)}"></label>`;
  }
  if (app === "cert_manager") return `<p class="hint">Issuer checkboxes are mutually exclusive. None selected keeps operator-only mode.</p>`;
  return `<p class="hint">Checking this option opens its fields in Preflight Init. This prototype keeps the checkbox and its label.</p>`;
}

function renderComponents() {
  const platforms = PLATFORMS.filter((platform) => state.platforms[platform.id]);
  if (!platforms.length) {
    $("component-mount").innerHTML = `${noticeHtml()}<p>Select a platform and component in Select Components. The forms open here.</p>`;
    return;
  }
  const html = platforms.map((platform) => {
    const available = availableApps(platform.id);
    const parked = (state.apps[platform.id] || []).filter((id) => !available.includes(id));
    const boxes = available.map((app) =>
      `<label><input type="checkbox" data-comp="${app}" data-comp-platform="${platform.id}" ${(state.apps[platform.id] || []).includes(app) ? "checked" : ""}> ${labelOf(app)}</label>`
    ).join("");
    const withForms = available.filter((id) => (state.apps[platform.id] || []).includes(id) && OPTIONS[id]);
    let config = "";
    if (withForms.length) {
      if (!withForms.includes(state.configTab[platform.id])) state.configTab[platform.id] = withForms[0];
      const current = state.configTab[platform.id];
      const tabs = withForms.map((id) =>
        `<button type="button" data-config-tab="${id}" data-config-platform="${platform.id}" aria-pressed="${id === current}">${labelOf(id)}</button>`
      ).join("");
      const chosen = new Set(state.options[current] || []);
      const body = (OPTIONS[current] || []).map((option) => {
        const on = chosen.has(option);
        return `<div class="check-line"><label><input type="checkbox" data-option="${option}" data-option-app="${current}" ${on ? "checked" : ""}> ${labelOf(option)}</label>
          <button class="help-q" type="button" data-help="${esc(labelOf(option))} is optional. Unchecked options are left out of generation.">?</button></div>
          ${on ? `<div class="option-box">${optionFields(current, option)}</div>` : ""}`;
      }).join("");
      config = `<div class="subtabs">${tabs}</div>${body}`;
    }
    const parkedNote = parked.length ? `<p class="hint">Kept, and left out of the current profile: ${parked.map(labelOf).join(", ")}.</p>` : "";
    return `<article class="platform-box"><h3>${platform.title}</h3><div class="check-grid">${boxes}</div>${parkedNote}${config}</article>`;
  }).join("");
  $("component-mount").innerHTML = noticeHtml() + html;
}

function renderReview() {
  const platforms = MANAGE.filter((item) => state.platforms[item.id]).map((item) => {
    const profile = state.profiles[item.id];
    return profile && profile !== "Custom" ? `${item.title} (${profile})` : item.title;
  });
  const components = selectedApps();
  const leftOut = [];
  if (state.aapChoice !== "install") leftOut.push("AAP installation");
  if (state.aapChoice === "none") leftOut.push("AAP connection");
  MANAGE.filter((item) => !state.platforms[item.id]).forEach((item) => leftOut.push(item.title));
  $("review-mount").innerHTML = `<div class="banner"><strong>${esc(state.form.env || "(no environment)")}</strong> on ${esc(state.form.domain || "(no domain)")}
      · ${esc(AAP_LABELS[state.aapChoice])}${state.aapChoice === "none" ? "" : ` · AAP ${esc(state.aapVersion)}`}
      · ${esc(platforms.join(", ") || "no platforms")}
      · ${esc(components.join(", ") || "no components")}</div>
    ${noticeHtml()}
    <p class="hint">Left out of the next generate: ${esc(leftOut.join(", "))}. The example run on screen keeps the inputs it started with.</p>`;
}

function renderPlaybooks() {
  const steps = [];
  const active = new Set(selectedApps());
  if (active.has("rhbk") && (state.options.rhbk || []).includes("client")) steps.push("Deploy RHBK client");
  if (active.has("openshift") && (state.options.openshift || []).includes("oauth_rhbk")) steps.push("Configure OpenShift OAuth");
  selectedApps().filter((id) => !["openshift", "rhbk"].includes(id)).forEach((id) => steps.push(`Configure ${labelOf(id)}`));
  if (!steps.length) steps.push("No playbooks until components are selected");
  $("playbook-mount").innerHTML = steps.map((step, index) =>
    `<div class="check-line" style="margin-bottom:8px">
      <label><input type="checkbox" checked> ${esc(step)}</label>
      <button class="tool-btn" type="button" data-playbook-options="${index}">Options</button>
      <button class="help-q" type="button" data-explain="${esc(step)}">?</button>
    </div>
    <div class="option-box" id="play-opt-${index}" hidden>
      <label class="field">state<select class="field"><option>present</option><option>absent</option></select></label>
      <label class="field">Extra -e<input class="field" placeholder="key=value"></label>
    </div>`
  ).join("");
}

function renderStages() {
  $("stages").innerHTML = STAGES.map((stage) => {
    const mark = stage.status === "done" ? "✓" : "";
    const text = stage.status === "done" ? "Completed" : stage.status === "running" ? "Running" : "Pending";
    return `<button class="stage" type="button" data-stage="${stage.id}" aria-pressed="${state.stage === stage.id}">
      <span class="dot ${stage.status}">${mark}</span>
      <span><span class="name">${stage.name}</span><br><span class="meta">${text}</span></span>
    </button>`;
  }).join("");
  const done = STAGES.filter((stage) => stage.status === "done").length;
  const status = state.running ? "Running" : done === STAGES.length ? "Complete" : "Idle";
  $("run-pill").textContent = status;
  $("workflow-pill").textContent = status;
  $("drawer-pill").textContent = status;
  $("run-meta").textContent = `Run pf-1842 · local bootstrap · ${done} of ${STAGES.length} completed`;
  const current = STAGES.find((stage) => stage.status === "running")
    || (state.running ? STAGES.find((stage) => stage.status === "pending") : null);
  $("drawer-title").textContent = `Bootstrap · ${current ? current.name : status}`;
  $("run-bootstrap").disabled = state.running;
  renderNav();
}

function visibleLines() {
  const query = $("log-search").value.trim().toLowerCase();
  return state.lines
    .map((line, index) => ({ ...line, index }))
    .filter((line) => line.index >= state.hiddenUntil)
    .filter((line) => !state.stage || line.stage === state.stage)
    .filter((line) => !query || line.text.toLowerCase().includes(query));
}

function renderLogs() {
  const font = `${state.font}px`;
  $("log").style.fontSize = font;
  $("font-label").textContent = font;
  $("font-caption").textContent = `Console font size: ${font}`;
  const lines = visibleLines();
  if (state.debug === "logs") {
    $("log").innerHTML = lines.map((line) => `<div class="${state.raw ? "muted" : line.cls}">${line.text}</div>`).join("")
      || `<div class="muted">Display cleared. Stored log is kept for download.</div>`;
  } else if (state.debug === "terminal") {
    $("log").innerHTML = `<div class="muted">Pod terminal placeholder. Session: ${$("term-state").textContent}.</div>`;
  } else {
    $("log").innerHTML = `<div class="muted">${DEBUG_TABS[state.debug][1]}</div>`;
  }
  $("drawer-log").textContent = state.lines.slice(-4).map((line) => line.text).join("\n");
  $("filter-caption").textContent = state.stage
    ? `Filtered to ${STAGES.find((stage) => stage.id === state.stage).name}`
    : "All stages";
  if ($("autoscroll").checked) $("log").scrollTop = $("log").scrollHeight;
}

function renderDebug() {
  $("debug-tabs").innerHTML = Object.entries(DEBUG_TABS).map(([id, [name]]) =>
    `<option value="${id}" ${id === state.debug ? "selected" : ""}>${name}</option>`
  ).join("");
  $("debug-help").textContent = DEBUG_TABS[state.debug][1];
}

function advance() {
  if (state.cursor >= NEXT_LINES.length) {
    state.running = false;
    renderStages();
    return;
  }
  const step = NEXT_LINES[state.cursor++];
  state.lines.push({ stage: step.stage, cls: step.cls, text: step.text });
  const stage = STAGES.find((item) => item.id === step.stage);
  if (step.mark === "running") {
    STAGES.forEach((item) => { if (item.status === "running") item.status = "done"; });
    stage.status = "running";
  }
  if (step.mark === "done") stage.status = "done";
  if (state.cursor >= NEXT_LINES.length) state.running = false;
  renderStages();
  renderLogs();
}

function openModal(title, body) {
  $("modal-title").textContent = title;
  $("modal-body").innerHTML = body;
  $("modal").classList.add("show");
}

function openAssistant(message) {
  $("assistant").classList.add("open");
  $("assistant-btn").setAttribute("aria-expanded", "true");
  if (message) $("ask-answer").textContent = message;
}

function closeMenus() {
  ["export-menu", "docs-menu", "actions-menu"].forEach((id) => { $(id).hidden = true; });
  ["export-btn", "docs-btn", "actions-btn"].forEach((id) => { $(id)?.setAttribute("aria-expanded", "false"); });
}

function download(filename, text) {
  const blob = new Blob([text], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function payload(scrubbed) {
  return {
    _note: "Illustrative Preflight Init prototype. Not a live preflight document.",
    environment: state.form.env,
    domain: state.form.domain,
    components: selectedApps(),
    keycloak: { ...state.kc },
    token: scrubbed ? "[redacted]" : "[not stored]"
  };
}

document.addEventListener("click", (event) => {
  const nav = event.target.closest("[data-nav]");
  if (nav) setSection(nav.dataset.nav);
  const next = event.target.closest("[data-next]");
  if (next) setSection(next.dataset.next);

  const platform = event.target.closest("[data-platform]");
  if (platform && event.target.matches("input")) {
    const id = platform.dataset.platform;
    state.platforms[id] = platform.checked;
    if (platform.checked) setNotice("platform-" + id, "");
    else setNotice("platform-" + id, `${MANAGE.find((item) => item.id === id).title} is no longer selected. Its settings are kept and left out of the run.`);
    renderPlatforms();
    renderComponentPick();
    renderNav();
  }
  const comp = event.target.closest("[data-comp]");
  if (comp && event.target.matches("input")) {
    captureKc();
    const platformId = comp.dataset.compPlatform;
    const list = new Set(state.apps[platformId] || []);
    if (comp.checked) list.add(comp.dataset.comp);
    else list.delete(comp.dataset.comp);
    state.apps[platformId] = [...list];
    renderComponentPick();
    if (state.section === "configure") renderComponents();
    renderNav();
  }
  const tab = event.target.closest("[data-config-tab]");
  if (tab) {
    captureKc();
    state.configTab[tab.dataset.configPlatform] = tab.dataset.configTab;
    renderComponents();
  }
  const option = event.target.closest("[data-option]");
  if (option && event.target.matches("input")) {
    captureKc();
    const app = option.dataset.optionApp;
    const list = new Set(state.options[app] || []);
    if (option.checked) list.add(option.dataset.option);
    else list.delete(option.dataset.option);
    state.options[app] = [...list];
    renderComponents();
  }
  const aap = event.target.closest("[data-aap]");
  if (aap) {
    state.aapTab = aap.dataset.aap;
    if (state.section === "platforms") renderPlatforms();
  }
  const help = event.target.closest("[data-help]");
  if (help) openModal("Help", `<p>${help.dataset.help}</p>`);
  const explain = event.target.closest("[data-explain]");
  if (explain) openAssistant(`Explain: ${explain.dataset.explain}. The live assistant answers from local ADO docs. This prototype does not search the bundle.`);
  const playOpt = event.target.closest("[data-playbook-options]");
  if (playOpt) $("play-opt-" + playOpt.dataset.playbookOptions).hidden = !$("play-opt-" + playOpt.dataset.playbookOptions).hidden;

  const mode = event.target.closest("[data-mode]");
  if (mode) {
    state.mode = mode.dataset.mode;
    $("layout").className = `layout ${state.mode}`;
    document.querySelectorAll("[data-mode]").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.mode === state.mode));
    });
  }
  const stage = event.target.closest("[data-stage]");
  if (stage) {
    state.stage = state.stage === stage.dataset.stage ? null : stage.dataset.stage;
    renderStages();
    renderLogs();
  }
  if (!event.target.closest(".menu")) closeMenus();
});

document.addEventListener("change", (event) => {
  const profile = event.target.closest("[data-profile]");
  if (profile) {
    const name = profile.value;
    const platformId = profile.dataset.profile;
    state.profiles[platformId] = name;
    if (name !== "Custom" && PROFILES[platformId][name]) {
      state.apps[platformId] = [...PROFILES[platformId][name]];
    }
    renderPlatforms();
    renderComponentPick();
    if (state.section === "configure") renderComponents();
    renderNav();
  }
  if (event.target.name === "aap-choice") {
    state.aapChoice = event.target.value;
    state.platforms.aap = state.aapChoice !== "none";
    syncVersion();
    setNotice("aap-choice", `AAP choice is now “${AAP_LABELS[state.aapChoice]}”. Step 2 follows that choice. Values already entered stay.`);
    renderNav();
    if (state.section === "path") renderPath();
  }
  if (event.target.id === "install-openshift") {
    state.installOpenShift = event.target.checked;
    renderNav();
    if (state.section === "path") renderPath();
  }
  if (event.target.name === "install-target") {
    captureActive();
    if (state.section === "path") renderPath();
  }
});

function toggleMenu(buttonId, menuId) {
  $(buttonId).addEventListener("click", (event) => {
    event.stopPropagation();
    const willOpen = $(menuId).hidden;
    closeMenus();
    $(menuId).hidden = !willOpen;
    $(buttonId).setAttribute("aria-expanded", String(willOpen));
  });
}
toggleMenu("export-btn", "export-menu");
toggleMenu("docs-btn", "docs-menu");
toggleMenu("actions-btn", "actions-menu");

$("assistant-btn").addEventListener("click", () => {
  const open = !$("assistant").classList.contains("open");
  $("assistant").classList.toggle("open", open);
  $("assistant-btn").setAttribute("aria-expanded", String(open));
});
$("assistant-close").addEventListener("click", () => {
  $("assistant").classList.remove("open");
  $("assistant-btn").setAttribute("aria-expanded", "false");
});
$("ask").addEventListener("input", () => {
  $("ask-answer").textContent = $("ask").value
    ? "No knowledge bundle is loaded in this prototype. The live assistant searches local ADO docs only."
    : "Ask a question, or use ? on a playbook step to explain it here.";
});

document.querySelectorAll("[data-doc]").forEach((button) => {
  button.addEventListener("click", () => {
    const kind = button.dataset.doc;
    if (kind === "collections") {
      setSection("tools");
      $("collections-panel").textContent = "Show Collections reads the collections installed in the preflight pod. This prototype does not query the pod.";
      return;
    }
    const copy = {
      collection: ["ADO Collection Documentation", "Live Preflight Init loads the collection README from the pod."],
      ui: ["ADO Preflight UI Documentation", "Live Preflight Init loads the UI docs. Known RHBK inheritance work stays in ado-preflight-ui."],
      bugs: ["Known bugs", "The known-bugs list stays in Help. This redesign does not change those bugs."]
    };
    openModal(copy[kind][0], `<p>${copy[kind][1]}</p>`);
    $("doc-panel").innerHTML = `<h3>${copy[kind][0]}</h3><p>${copy[kind][1]}</p>`;
    setSection("docs");
  });
});

$("modal-close").addEventListener("click", () => $("modal").classList.remove("show"));
$("modal").addEventListener("click", (event) => { if (event.target.id === "modal") $("modal").classList.remove("show"); });

$("theme-btn").addEventListener("click", () => {
  const dark = document.documentElement.dataset.theme === "dark";
  document.documentElement.dataset.theme = dark ? "light" : "dark";
});

$("import-btn").addEventListener("click", () => $("import-file").click());
$("tool-import").addEventListener("click", () => $("import-file").click());
$("import-file").addEventListener("change", async () => {
  const file = $("import-file").files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("JSON object required");
    if (typeof data.environment === "string") $("env-name").value = data.environment;
    const count = Array.isArray(data.components) ? data.components.length : 0;
    toast(`Loaded ${file.name}. ${count} components. Secrets were not kept.`);
  } catch (error) {
    toast(`Import failed: ${error.message}`);
  }
  $("import-file").value = "";
});

function saveJson(scrubbed) {
  download(scrubbed ? "ado-preflight-init-scrubbed.json" : "ado-preflight-init.json", JSON.stringify(payload(scrubbed), null, 2));
}
$("download-json").addEventListener("click", () => saveJson(false));
$("download-scrubbed").addEventListener("click", () => saveJson(true));
$("act-download").addEventListener("click", () => saveJson(false));
$("act-scrubbed").addEventListener("click", () => saveJson(true));
$("tool-download").addEventListener("click", () => saveJson(false));
$("tool-scrubbed").addEventListener("click", () => saveJson(true));
["upload-encrypted", "act-encrypted", "tool-encrypted"].forEach((id) => {
  $(id).addEventListener("click", () => toast("Upload encrypted JSON to Git stays in the live app. Not run here."));
});
["act-reset", "tool-reset"].forEach((id) => $(id).addEventListener("click", () => toast("Reset form clears the live Preflight Init form. Not applied here.")));
["act-flush", "tool-flush"].forEach((id) => $(id).addEventListener("click", () => toast("Flush pod workspace is a live server action. Not run here.")));
["act-flush-col", "tool-flush-col"].forEach((id) => $(id).addEventListener("click", () => toast("Flush workspace + collections is a live server action. Not run here.")));
$("tool-deploy").addEventListener("click", () => toast("Deploy to OpenShift uses the API host and token from Environment Setup. Not run here."));
$("tool-collections").addEventListener("click", () => {
  $("collections-panel").textContent = "Show Collections reads the collections installed in the preflight pod. This prototype does not query the pod.";
});
$("run-playbooks").addEventListener("click", () => toast("Run generated playbooks uses the live pod after bootstrap. Not run here."));
$("lookup-ops").addEventListener("click", () => {
  $("lookup-note").textContent = (state.form.ocpHost || "").trim()
    ? "Lookup uses /api/openshift/packagemanifests. Not called from this prototype."
    : "Enter an OpenShift API host in Environment Setup first.";
});

if ($("go-execute")) $("go-execute").addEventListener("click", () => setSection("execution"));
$("open-console").addEventListener("click", () => { setSection("execution"); state.mode = "split"; $("layout").className = "layout split"; });
$("drawer-split").addEventListener("click", () => setSection("execution"));
$("drawer-collapse").addEventListener("click", () => $("drawer").classList.toggle("collapsed"));
$("jump-logs").addEventListener("click", () => { state.debug = "logs"; renderDebug(); renderLogs(); });
$("workflow-preview").addEventListener("click", () => openModal("Workflow preview", "<p>The live Controller workflow preview graphs job templates for the current selection. This prototype does not load that graph.</p>"));
$("tool-preview").addEventListener("click", () => openModal("Workflow preview", "<p>The live Controller workflow preview graphs job templates for the current selection. This prototype does not load that graph.</p>"));

function enterFull() {
  document.body.classList.toggle("fs");
  setSection("execution");
  $("fullscreen-btn").textContent = document.body.classList.contains("fs") ? "Exit full screen" : "Full screen";
}
$("fullscreen-btn").addEventListener("click", enterFull);
$("console-full").addEventListener("click", enterFull);
document.addEventListener("keydown", (event) => { if (event.key === "Escape") document.body.classList.remove("fs"); });

$("font-dec").addEventListener("click", () => { state.font = Math.max(11, state.font - 1); renderLogs(); });
$("font-inc").addEventListener("click", () => { state.font = Math.min(22, state.font + 1); renderLogs(); });
$("font-label").addEventListener("click", () => { state.font = 13; renderLogs(); });
$("raw-toggle").addEventListener("click", () => { state.raw = !state.raw; renderLogs(); });
$("log-search").addEventListener("input", renderLogs);
$("clear-search").addEventListener("click", () => { $("log-search").value = ""; renderLogs(); });
$("clear-display").addEventListener("click", () => { state.hiddenUntil = state.lines.length; renderLogs(); toast("Display cleared. Download still has the stored run."); });
$("copy-log").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(visibleLines().map((line) => line.text).join("\n"));
    toast("Copied the visible console text.");
  } catch { toast("Copy is unavailable in this browser session."); }
});
$("download-log").addEventListener("click", () => download("bootstrap-pf-1842.log", state.lines.map((line) => line.text).join("\n")));
$("reconnect").addEventListener("click", () => {
  $("term-state").textContent = "reconnecting";
  setTimeout(() => { $("term-state").textContent = "connected"; if (state.debug === "terminal") renderLogs(); }, 400);
});
$("debug-tabs").addEventListener("change", () => {
  state.debug = $("debug-tabs").value;
  $("debug-help").textContent = DEBUG_TABS[state.debug][1];
  renderLogs();
});
$("continue-example").addEventListener("click", advance);
$("run-bootstrap").addEventListener("click", () => toast("pf-1842 is already running. Moving between steps does not interrupt it."));
$("nav-toggle").addEventListener("click", () => { $("sidebar").hidden = !$("sidebar").hidden; });

document.addEventListener("click", (event) => {
  const button = event.target.closest(".secret-toggle");
  if (!button) return;
  const input = button.previousElementSibling;
  if (!input) return;
  const reveal = input.type === "password";
  input.type = reveal ? "text" : "password";
  button.textContent = reveal ? "Hide" : "Show";
  clearTimeout(button._mask);
  if (reveal) button._mask = setTimeout(() => { input.type = "password"; button.textContent = "Show"; }, 30000);
});

document.addEventListener("input", (event) => {
  if (event.target.id === "kc-host" || event.target.id === "kc-host-2") state.kc.host = event.target.value;
  if (event.target.id === "kc-realm" || event.target.id === "kc-realm-2") state.kc.realm = event.target.value;
  if (event.target.id === "kc-client" || event.target.id === "kc-client-2") state.kc.client = event.target.value;
});

syncVersion();
renderEnvironment();
renderDebug();
renderStages();
renderLogs();
renderNav();
