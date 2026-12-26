CREATE TABLE users (
	id VARCHAR(128) NOT NULL, 
	email VARCHAR(320), 
	name VARCHAR(200), 
	company_name VARCHAR(200), 
	cash_on_hand FLOAT, 
	monthly_expenses FLOAT, 
	voice_notes TEXT, 
	investor_emails JSON NOT NULL, 
	github_repos JSON NOT NULL, 
	onboarded BOOLEAN NOT NULL, 
	business_type VARCHAR(40), 
	workspace JSON, 
	created_at DATETIME NOT NULL, 
	PRIMARY KEY (id)
);
CREATE TABLE emails (
	id VARCHAR(128) NOT NULL, 
	user_id VARCHAR(128) NOT NULL, 
	thread_id VARCHAR(128), 
	message_id_header VARCHAR(512), 
	from_name VARCHAR(320), 
	from_email VARCHAR(320), 
	"to" TEXT, 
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
CREATE INDEX ix_incidents_monitor_id ON incidents (monitor_id);
CREATE INDEX ix_incidents_user_id ON incidents (user_id);