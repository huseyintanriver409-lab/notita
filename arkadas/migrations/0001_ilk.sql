CREATE TABLE people (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 40),
  setup INTEGER NOT NULL CHECK(setup IN (0,1)),
  reviews INTEGER NOT NULL DEFAULT 0 CHECK(reviews IN (0,1)),
  hidden TEXT NOT NULL DEFAULT '[]' CHECK(json_array_length(hidden)<=5000),
  library TEXT NOT NULL DEFAULT '{"works":[],"kinds":[]}',
  libraryAt TEXT,
  version INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE devices (
  hash TEXT PRIMARY KEY NOT NULL,
  person TEXT NOT NULL REFERENCES people DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX devices_person ON devices(person);
CREATE TABLE codes (
  hash TEXT PRIMARY KEY NOT NULL,
  person TEXT NOT NULL REFERENCES people,
  kind TEXT NOT NULL CHECK(kind IN ('device','friend')),
  expiresAt TEXT NOT NULL,
  UNIQUE(person,kind)
);
CREATE TABLE attempts (
  id TEXT PRIMARY KEY NOT NULL,
  ipHash TEXT NOT NULL,
  person TEXT REFERENCES people,
  at TEXT NOT NULL
);
CREATE INDEX attempts_ip ON attempts(ipHash,at);
CREATE INDEX attempts_person ON attempts(person,at);
CREATE INDEX attempts_time ON attempts(at);

CREATE TABLE relations (
  sender TEXT NOT NULL REFERENCES people,
  recipient TEXT NOT NULL REFERENCES people,
  accepted INTEGER NOT NULL DEFAULT 0 CHECK(accepted IN (0,1)),
  CHECK(sender<>recipient),
  PRIMARY KEY(sender,recipient)
);
CREATE UNIQUE INDEX pair ON relations(min(sender,recipient),max(sender,recipient));
CREATE INDEX incoming ON relations(recipient,accepted);
CREATE VIEW contacts AS
  SELECT sender AS person,recipient AS other,accepted FROM relations
  UNION ALL SELECT recipient,sender,accepted FROM relations;
CREATE VIEW sessions AS
  SELECT d.hash,p.id,p.setup OR EXISTS(
    SELECT 1 FROM contacts WHERE person=p.id AND accepted=1
  ) AS trusted FROM devices d JOIN people p ON p.id=d.person;

CREATE TABLE lists (
  id TEXT PRIMARY KEY NOT NULL,
  owner TEXT NOT NULL REFERENCES people,
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 60)
);
CREATE INDEX owned ON lists(owner);
CREATE TABLE members (
  list TEXT NOT NULL REFERENCES lists,
  person TEXT NOT NULL REFERENCES people,
  PRIMARY KEY(list,person)
);
CREATE INDEX memberships ON members(person,list);
CREATE TABLE items (
  id TEXT PRIMARY KEY NOT NULL,
  list TEXT NOT NULL REFERENCES lists,
  kind TEXT NOT NULL,
  title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 300),
  folded TEXT NOT NULL,
  custom TEXT,
  addedBy TEXT NOT NULL REFERENCES people,
  addedAt TEXT NOT NULL,
  UNIQUE(list,kind,folded)
);
CREATE INDEX contributions ON items(addedBy);
