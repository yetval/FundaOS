"""Small stand-ins for Gmail's IMAP and SMTP servers and Google Calendar's iCal address. All on this computer, over TLS."""

from __future__ import annotations

import base64
import datetime as dt
import re
import socketserver
import ssl
import threading
from dataclasses import dataclass, field
from email import message_from_bytes
from pathlib import Path

ADDRESS = "ada@lumenlabs.dev"
PASSWORD = "abcdefghijklmnop"


def certificate(folder: Path) -> Path:
    """A throwaway certificate for localhost, with its key, in one file."""
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, "localhost")])
    now = dt.datetime.now(dt.timezone.utc)
    names = [x509.DNSName("localhost"), x509.DNSName("calendar.google.com")]
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - dt.timedelta(days=1))
        .not_valid_after(now + dt.timedelta(days=2))
        .add_extension(x509.SubjectAlternativeName(names), critical=False)
        .add_extension(x509.BasicConstraints(ca=True, path_length=None), critical=True)
        .sign(key, hashes.SHA256())
    )
    path = folder / "localhost.pem"
    pem = serialization.Encoding.PEM
    path.write_bytes(
        cert.public_bytes(pem) + key.private_bytes(pem, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
    )
    return path


class _Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(self, cert: Path, handler: type[socketserver.BaseRequestHandler], google: Google):
        super().__init__(("127.0.0.1", 0), handler)
        self.google = google
        self.tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        self.tls.load_cert_chain(cert)
        threading.Thread(target=self.serve_forever, args=(0.05,), daemon=True).start()

    @property
    def port(self) -> int:
        return self.server_address[1]

    def finish_request(self, request, client_address):
        try:
            with self.tls.wrap_socket(request, server_side=True) as wrapped:
                self.RequestHandlerClass(wrapped, client_address, self)
        except OSError:  # the client left, or didn't trust the certificate
            pass


@dataclass
class Mail:
    raw: bytes
    gm_id: int
    thread: int = 77
    when: str = "21-Dec-2026 09:30:00 +0000"


@dataclass
class Google:
    """What the fake account holds, what went wrong on purpose, and everything that was asked."""

    inbox: list[Mail] = field(default_factory=list)
    sent: list[bytes] = field(default_factory=list)
    envelopes: list[tuple[str, list[str]]] = field(default_factory=list)
    log: list[str] = field(default_factory=list)
    refuse_login: str | None = None
    refuse_address: str | None = None
    sent_folder: str | None = '"[Gmail]/Gesendet"'
    lose: str | None = None  # "answer": taken, but the answer is lost. "email": lost before it was taken.
    calendar: bytes = b""
    calendar_status: int = 200
    downloads: int = 0
    by_date: bool = False  # keeps to newer_than, like Gmail does


def _days(command: str) -> int:
    return int(re.search(r"newer_than:(\d+)d", command)[1])


def _age(mail: Mail) -> dt.timedelta:
    return dt.datetime.now(dt.timezone.utc) - dt.datetime.strptime(mail.when, "%d-%b-%Y %H:%M:%S %z")


class _Imap(socketserver.StreamRequestHandler):
    def say(self, text: str) -> None:
        self.wfile.write(text.encode() + b"\r\n")

    def handle(self) -> None:
        google: Google = self.server.google
        folder = ""
        self.say("* OK Gimap ready")
        while line := self.rfile.readline().decode():
            tag, command = line.strip().split(" ", 1)
            google.log.append(command if not command.startswith("LOGIN") else "LOGIN")
            word = command.split(" ")[0].upper()
            if word == "CAPABILITY":
                self.say("* CAPABILITY IMAP4rev1 X-GM-EXT-1 AUTH=PLAIN")
            elif word == "LOGIN":
                if google.refuse_login or command != f'LOGIN {ADDRESS} "{PASSWORD}"':
                    self.say(f"{tag} NO {google.refuse_login or '[AUTHENTICATIONFAILED] Invalid credentials (Failure)'}")
                    continue
            elif word == "LIST":
                self.say('* LIST (\\HasNoChildren) "/" "INBOX"')
                if google.sent_folder:
                    self.say(f'* LIST (\\HasNoChildren \\Sent) "/" {google.sent_folder}')
            elif word == "EXAMINE":
                folder = command.split(" ", 1)[1]
                self.say(f"* {len(google.inbox)} EXISTS")
            elif "X-GM-RAW" in command:
                self.say("* SEARCH " + " ".join(str(i + 1) for i, m in enumerate(google.inbox) if not google.by_date or _age(m) < dt.timedelta(days=_days(command))))
            elif "SEARCH X-GM-MSGID" in command:
                wanted = int(command.rsplit(" ", 1)[1])
                self.say("* SEARCH " + " ".join(str(i + 1) for i, mail in enumerate(google.inbox) if mail.gm_id == wanted))
            elif "HEADER Message-ID" in command:
                wanted = command.rsplit(" ", 1)[1].strip('"')
                hits = [str(i + 1) for i, raw in enumerate(google.sent) if message_from_bytes(raw)["Message-ID"] == wanted]
                self.say("* SEARCH " + " ".join(hits if folder == google.sent_folder else []))
            elif "FETCH" in command:
                self.fetch(command, google)
            elif word == "LOGOUT":
                self.say("* BYE")
                self.say(f"{tag} OK bye")
                return
            else:
                self.say(f"{tag} BAD unknown")
                continue
            self.say(f"{tag} OK done")

    def fetch(self, command: str, google: Google) -> None:
        for uid in map(int, command.split(" ")[2].split(",")):
            mail = google.inbox[uid - 1]
            if "BODY.PEEK" not in command:
                self.say(f"* {uid} FETCH (X-GM-MSGID {mail.gm_id} UID {uid})")
                continue
            size = int(re.search(r"<0\.(\d+)>", command)[1])
            raw = mail.raw[:size]
            self.wfile.write(f'* {uid} FETCH (X-GM-THRID {mail.thread} UID {uid} INTERNALDATE "{mail.when}" BODY[]<0> {{{len(raw)}}}\r\n'.encode())
            self.wfile.write(raw + b")\r\n")


class _Smtp(socketserver.StreamRequestHandler):
    def say(self, text: str) -> None:
        self.wfile.write(text.encode() + b"\r\n")

    def handle(self) -> None:
        google: Google = self.server.google
        sender, to = "", []
        self.say("220 smtp ready")
        while line := self.rfile.readline().decode().strip():
            word = line.split(" ")[0].upper()
            google.log.append("SMTP " + (line if word != "AUTH" else "AUTH"))
            if word == "EHLO":
                self.say("250-hello")
                self.say("250 AUTH PLAIN")
            elif word == "AUTH":
                ok = base64.b64decode(line.split(" ")[2]).decode() == f"\0{ADDRESS}\0{PASSWORD}"
                self.say("235 ok" if ok else "535 5.7.8 Username and Password not accepted.")
            elif word == "MAIL":
                sender = line
                self.say("250 ok")
            elif word == "RCPT":
                to.append(re.search(r"<(.*)>", line)[1])
                self.say("550 5.1.1 no such address" if to[-1] == google.refuse_address else "250 ok")
            elif word == "DATA":
                self.say("354 go on")
                lines = []
                while (part := self.rfile.readline()) not in (b".\r\n", b""):
                    lines.append(part[1:] if part.startswith(b"..") else part)
                if google.lose != "email":
                    google.sent.append(b"".join(lines))
                    google.envelopes.append((sender, to))
                if google.lose:
                    return
                self.say("250 2.0.0 OK")
            elif word == "QUIT":
                self.say("221 bye")
                return
            else:
                self.say("250 ok")


class _Calendar(socketserver.StreamRequestHandler):
    def handle(self) -> None:
        google: Google = self.server.google
        while self.rfile.readline().strip():
            pass
        google.downloads += 1
        extra = "Location: https://example.com/\r\n" if google.calendar_status == 302 else ""
        head = f"HTTP/1.1 {google.calendar_status} x\r\nContent-Length: {len(google.calendar)}\r\nConnection: close\r\n{extra}\r\n"
        self.wfile.write(head.encode() + google.calendar)


def start(cert: Path, google: Google) -> dict[str, _Server]:
    return {"imap": _Server(cert, _Imap, google), "smtp": _Server(cert, _Smtp, google), "calendar": _Server(cert, _Calendar, google)}
