CREATE TABLE users (
	id VARCHAR(128) NOT NULL, 
	email VARCHAR(320), 
	name VARCHAR(200), 
	company_name VARCHAR(200), 
	cash_on_hand FLOAT, 
	monthly_expenses FLOAT, 
	numbers_as_of DATETIME, 
	voice_notes TEXT, 
	investor_emails JSON NOT NULL, 
	github_repos JSON NOT NULL, 
	onboarded BOOLEAN NOT NULL, 
	business_type VARCHAR(40), 
	workspace JSON, 
	runway_plan JSON, 
	tz_offset INTEGER, 
	role VARCHAR(20), 
	role_workspaces JSON, 
	selected_apps JSON, 
	ai_models JSON, 
	ai_monthly_budget INTEGER, 
	stack JSON, 
	fundraise JSON, 
	media JSON, 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id)
);
CREATE TABLE oauth_values (
	"key" VARCHAR(160) NOT NULL, 
	value TEXT NOT NULL, 
	expires_at DATETIME, 
	PRIMARY KEY ("key")
);
CREATE TABLE emails (
	id VARCHAR(128) NOT NULL, 
	user_id VARCHAR(128) NOT NULL, 
	thread_id VARCHAR(128), 
	message_id_header VARCHAR(512), 
	from_name VARCHAR(320), 
	from_email VARCHAR(320), 
	"to" TEXT, 
	reply_to VARCHAR(320), 
	subject TEXT, 
	snippet TEXT, 
	body TEXT, 
	received_at DATETIME, 
	lane VARCHAR(16), 
	reason TEXT, 
	summary TEXT, 
	draft TEXT, 
	draft_sources JSON NOT NULL, 
	status VARCHAR(16) NOT NULL, 
	sent_at DATETIME, 
	done_at DATETIME, 
	snoozed_until DATETIME, 
	PRIMARY KEY (id), 
	FOREIGN KEY(user_id) REFERENCES users (id)
);
CREATE INDEX ix_emails_received_at ON emails (received_at);
CREATE INDEX ix_emails_user_id ON emails (user_id);
CREATE INDEX ix_emails_from_email ON emails (from_email);
CREATE TABLE promises (
	id INTEGER NOT NULL, 
	user_id VARCHAR(128) NOT NULL, 
	email_id VARCHAR(128) NOT NULL, 
	thread_id VARCHAR(128), 
	created_at DATETIME NOT NULL, 
	bug BOOLEAN NOT NULL, 
	fix_email_id VARCHAR(128), 
	fix_started_at DATETIME, 
	ready_at DATETIME, 
	commits JSON, 
	files INTEGER, 
	shipped_at DATETIME, 
	pr JSON, 
	draft TEXT, 
	draft_sources JSON, 
	told_at DATETIME, 
	told_email_id VARCHAR(128), 
	seen_at DATETIME, 
	dropped_at DATETIME, 
	PRIMARY KEY (id), 
	FOREIGN KEY(user_id) REFERENCES users (id)
);
CREATE INDEX ix_promises_user_id ON promises (user_id);
CREATE INDEX ix_promises_email_id ON promises (email_id);
CREATE INDEX ix_promises_thread_id ON promises (thread_id);
CREATE TABLE monitors (
	id INTEGER NOT NULL, 
	user_id VARCHAR(128) NOT NULL, 
	name VARCHAR(200) NOT NULL, 
	url TEXT NOT NULL, 
	last_status VARCHAR(16) NOT NULL, 
	last_checked_at DATETIME, 
	last_latency_ms INTEGER, 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(user_id) REFERENCES users (id)
);
CREATE INDEX ix_monitors_user_id ON monitors (user_id);
CREATE TABLE briefs (
	id INTEGER NOT NULL, 
	user_id VARCHAR(128) NOT NULL, 
	created_at DATETIME NOT NULL, 
	headline TEXT NOT NULL, 
	items JSON NOT NULL, 
	facts JSON, 
	written_by VARCHAR(16), 
	PRIMARY KEY (id), 
	FOREIGN KEY(user_id) REFERENCES users (id)
);
CREATE INDEX ix_briefs_created_at ON briefs (created_at);
CREATE INDEX ix_briefs_user_id ON briefs (user_id);
CREATE TABLE investor_updates (
	id INTEGER NOT NULL, 
	user_id VARCHAR(128) NOT NULL, 
	created_at DATETIME NOT NULL, 
	period VARCHAR(32) NOT NULL, 
	subject TEXT NOT NULL, 
	body TEXT NOT NULL, 
	metrics JSON NOT NULL, 
	recipients JSON NOT NULL, 
	status VARCHAR(16) NOT NULL, 
	sent_at DATETIME, 
	PRIMARY KEY (id), 
	FOREIGN KEY(user_id) REFERENCES users (id)
);
CREATE INDEX ix_investor_updates_user_id ON investor_updates (user_id);
CREATE TABLE credentials (
	user_id VARCHAR(128) NOT NULL, 
	name VARCHAR(80) NOT NULL, 
	value TEXT NOT NULL, 
	updated_at DATETIME NOT NULL, 
	PRIMARY KEY (user_id, name), 
	FOREIGN KEY(user_id) REFERENCES users (id)
);
CREATE TABLE ai_usage (
	id INTEGER NOT NULL, 
	user_id VARCHAR(128) NOT NULL, 
	at DATETIME NOT NULL, 
	tier VARCHAR(20) NOT NULL, 
	provider VARCHAR(20) NOT NULL, 
	model VARCHAR(120) NOT NULL, 
	input_tokens INTEGER NOT NULL, 
	output_tokens INTEGER NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(user_id) REFERENCES users (id)
);
CREATE INDEX ix_ai_usage_user_id ON ai_usage (user_id);
CREATE INDEX ix_ai_usage_at ON ai_usage (at);
CREATE TABLE checks (
	id INTEGER NOT NULL, 
	monitor_id INTEGER NOT NULL, 
	checked_at DATETIME NOT NULL, 
	ok BOOLEAN NOT NULL, 
	status_code INTEGER, 
	latency_ms INTEGER, 
	error TEXT, 
	PRIMARY KEY (id), 
	FOREIGN KEY(monitor_id) REFERENCES monitors (id) ON DELETE CASCADE
);
CREATE INDEX ix_checks_checked_at ON checks (checked_at);
CREATE INDEX ix_checks_monitor_id ON checks (monitor_id);
CREATE TABLE incidents (
	id INTEGER NOT NULL, 
	user_id VARCHAR(128) NOT NULL, 
	monitor_id INTEGER NOT NULL, 
	started_at DATETIME NOT NULL, 
	resolved_at DATETIME, 
	cause TEXT, 
	summary TEXT, 
	log JSON NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(user_id) REFERENCES users (id), 
	FOREIGN KEY(monitor_id) REFERENCES monitors (id) ON DELETE CASCADE
);
CREATE INDEX ix_incidents_user_id ON incidents (user_id);
CREATE INDEX ix_incidents_monitor_id ON incidents (monitor_id);