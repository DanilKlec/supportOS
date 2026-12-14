"""Прогон сценариев тикетов на тестовом Zammad (см. README в этой папке).

Почта идёт через локальный GreenMail: письма игроков кладутся в ящик support@project.com
с нужным адресом в To/Cc, как это делает Gmail с адресами support+команда@.
"""
import imaplib
import json
import os
import smtplib
import sys
import time
import uuid
from email.message import EmailMessage
from email import message_from_bytes, policy

import requests

URL = os.environ.get("ZAMMAD_URL", "http://localhost:8080").rstrip("/")
TOKEN = os.environ["ZAMMAD_TOKEN"]
SMTP = ("localhost", 3025)
IMAP = ("localhost", 3143)
PASSWORD = "Agent-Pass-2026!"

results = []


def check(name, ok, detail=""):
    results.append((name, bool(ok), detail))
    print(("OK   " if ok else "FAIL ") + name + (f" — {detail}" if detail else ""))


def api(method, path, as_user=None, **kwargs):
    headers = {"Authorization": f"Token token={TOKEN}", "Content-Type": "application/json"}
    if as_user:
        headers["X-On-Behalf-Of"] = as_user
    r = requests.request(method, f"{URL}/api/v1{path}", headers=headers, **kwargs)
    try:
        body = r.json()
    except ValueError:
        body = r.text
    return r.status_code, body


def get(path, **kw):
    return api("GET", path, **kw)[1]


def ensure_agent(login, name, groups, roles=("Agent",)):
    found = get(f"/users/search?query=login:{login}&limit=1")
    gids = {str(group_id): ["full"] for group_id in groups}
    body = {"login": login, "email": login, "firstname": name, "lastname": "Тест", "password": PASSWORD,
            "roles": list(roles), "group_ids": gids, "active": True}
    if found:
        api("PUT", f"/users/{found[0]['id']}", json=body)
        return found[0]["id"]
    status, user = api("POST", "/users", json=body)
    assert status == 201, user
    return user["id"]


def send_mail(frm, to, subject, body, cc=None, in_reply_to=None, references=None):
    msg = EmailMessage()
    msg["From"] = frm
    msg["To"] = to
    if cc:
        msg["Cc"] = cc
    msg["Subject"] = subject
    msg["Message-ID"] = f"<{uuid.uuid4()}@gmail.test>"
    if in_reply_to:
        msg["In-Reply-To"] = in_reply_to
        msg["References"] = references or in_reply_to
    msg.set_content(body)
    with smtplib.SMTP(*SMTP) as s:
        # Envelope goes to the one real mailbox, the headers keep the +alias.
        s.send_message(msg, from_addr=frm, to_addrs=["support@project.com"])
    return msg["Message-ID"]


def mailbox(user):
    imap = imaplib.IMAP4(*IMAP)
    imap.login(user, "pass")
    imap.select("INBOX")
    _, data = imap.search(None, "ALL")
    out = []
    for num in data[0].split():
        _, msg = imap.fetch(num, "(RFC822)")
        out.append(message_from_bytes(msg[0][1], policy=policy.default))
    imap.logout()
    return out


def wait(fn, timeout=120, step=3):
    end = time.time() + timeout
    while time.time() < end:
        value = fn()
        if value:
            return value
        time.sleep(step)
    return None


def ticket_by_subject(subject):
    found = get("/tickets?per_page=100&sort_by=id&order_by=desc&expand=true")
    found = [t for t in found if t["title"] == subject] if isinstance(found, list) else []
    return found or None


def main():
    groups = {g["name"]: g["id"] for g in get("/groups")}
    me = get("/users/me")
    api("PUT", f"/users/{me['id']}", json={"group_ids": {str(i): ["full"] for i in groups.values()}})
    states = {s["name"]: s["id"] for s in get("/ticket_states")}
    macros = {m["name"]: m["id"] for m in get("/macros")}
    agents = {
        "support": ensure_agent("support1@project.com", "Саппорт", [groups["Support"]]),
        "kyc": ensure_agent("kyc1@project.com", "КУС", [groups["KYC"]]),
        "risk": ensure_agent("risk1@project.com", "Риск", [groups["Risk"]]),
        "sport": ensure_agent("sport1@project.com", "Спорт", [groups["Sport"]]),
        "shift": ensure_agent("shift1@project.com", "Шифт", [groups["Shift"]]),
        "vip": ensure_agent("vip1@project.com", "VIP", [groups["VIP"]]),
    }
    run = time.strftime("%H%M%S")
    print(f"run {run}")

    # 1. Создание тикетов из писем
    cases = [
        ("support@project.com", None, "Support", f"[{run}] Не приходит выплата"),
        ("support+risk@project.com", None, "Risk", f"[{run}] Заблокировали аккаунт"),
        ("support+sport@project.com", None, "Sport", f"[{run}] Не рассчитали ставку"),
        ("support+kyc@project.com", None, "KYC", f"[{run}] Документы на верификацию"),
        ("support@project.com", "support+risk@project.com", "Risk", f"[{run}] Копия на риск"),
    ]
    first_mid = {}
    for to, cc, _, subject in cases:
        first_mid[subject] = send_mail("player@gmail.test", to, subject, "Здравствуйте, помогите пожалуйста.", cc=cc)
    tickets = {}
    for to, cc, group, subject in cases:
        found = wait(lambda: ticket_by_subject(subject))
        t = found[0] if found else None
        tickets[subject] = t
        check(f"письмо на {to}{' (cc ' + cc + ')' if cc else ''} → группа {group}", t and t["group"] == group,
              f"#{t['number']} группа {t['group']}" if t else "тикет не создан")

    risk = tickets[cases[1][3]]
    # 2. Ответ агента Risk уходит с адреса команды, ответ игрока попадает в тот же тикет
    status, art = api("POST", "/ticket_articles", as_user="risk1@project.com", json={
        "ticket_id": risk["id"], "to": "player@gmail.test", "subject": risk["title"], "body": "Проверяем, ответим в течение дня.",
        "type": "email", "internal": False, "content_type": "text/plain"})
    check("агент Risk отвечает письмом", status == 201, f"HTTP {status}")
    reply = wait(lambda: [m for m in mailbox("player@gmail.test") if risk["number"] in str(m["Subject"])])
    check("ответ игроку ушёл с support+risk@", reply and "support+risk@project.com" in str(reply[-1]["From"]),
          str(reply[-1]["From"]) if reply else "письмо не дошло")
    if reply:
        out = reply[-1]
        send_mail("player@gmail.test", str(out["From"]), "Re: " + str(out["Subject"]), "Спасибо, жду.",
                  in_reply_to=out["Message-ID"])
        n = wait(lambda: (lambda a: any("Спасибо, жду" in (x["body"] or "") for x in a) and a)(get(f"/ticket_articles/by_ticket/{risk['id']}")))
        check("ответ игрока (Re: с номером) — в той же ветке", n, f"{len(n) if n else 0} статьи в тикете")
        # Ответ без номера в теме, только по In-Reply-To
        other = f"[{run}] Ещё вопрос"
        send_mail("player@gmail.test", "support+risk@project.com", other, "И ещё вопрос по блокировке.",
                  in_reply_to=out["Message-ID"])
        n = wait(lambda: (lambda a: any("И ещё вопрос" in (x["body"] or "") for x in a) and a)(get(f"/ticket_articles/by_ticket/{risk['id']}")), timeout=90)
        check("ответ игрока с другой темой (только In-Reply-To) — в той же ветке, без нового тикета", n and not ticket_by_subject(other),
              "новый тикет создан" if ticket_by_subject(other) else "")

    # 3. «Спорт чек» из KYC
    kyc = tickets[cases[3][3]]
    api("PUT", f"/tickets/{kyc['id']}", json={"owner_id": agents["kyc"], "state_id": states["open"]})
    status, body = api("POST", "/tickets/mass_macro",
                       json={"macro_id": macros["Спорт чек"], "ticket_ids": [kyc["id"]]})
    t = get(f"/tickets/{kyc['id']}?expand=true")
    tags = get(f"/tags?object=Ticket&o_id={kyc['id']}")["tags"]
    check("макрос «Спорт чек»: тикет KYC → Sport, ответственный снят, тег", status == 200 and t["group"] == "Sport" and t["owner_id"] == 1 and "спорт-чек" in tags,
          f"HTTP {status}, группа {t['group']}, owner {t['owner_id']}, теги {tags}")
    arts = get(f"/ticket_articles/by_ticket/{kyc['id']}")
    check("макрос оставил внутреннюю заметку", any(a["internal"] and "спортивные ставки" in (a["body"] or "") for a in arts))
    status, _ = api("GET", f"/tickets/{kyc['id']}", as_user="kyc1@project.com")
    check("KYC после передачи больше не видит тикет (нет доступа к Sport)", status in (403, 404), f"HTTP {status}")
    status, _ = api("GET", f"/tickets/{kyc['id']}", as_user="sport1@project.com")
    check("Sport видит переданный тикет", status == 200, f"HTTP {status}")
    sup = tickets[cases[0][3]]
    status, body = api("POST", "/tickets/mass_macro", json={"macro_id": macros["Спорт чек"], "ticket_ids": [sup["id"]]})
    check("«Спорт чек» нельзя применить к тикету не из KYC", status == 422, f"HTTP {status} {str(body)[:80]}")

    # 4. Ответ игрока на старый адрес после передачи
    send_mail("player@gmail.test", "support+kyc@project.com", f"Re: [Ticket#{kyc['number']}] {kyc['title']}", "Я отправил документы.")
    time.sleep(2)
    a = wait(lambda: (lambda x: any("Я отправил" in (y["body"] or "") for y in x) and x)(get(f"/ticket_articles/by_ticket/{kyc['id']}")), timeout=90)
    t = get(f"/tickets/{kyc['id']}?expand=true")
    check("ответ игрока на support+kyc@ после передачи остаётся в Sport-тикете", a and t["group"] == "Sport", f"группа {t['group']}")

    # 5. Бездеп → Shift
    api("PUT", f"/tickets/{sup['id']}", json={"owner_id": agents["support"], "state_id": states["open"], "request_type": "Бонус"})
    status, _ = api("POST", "/tickets/mass_macro",
                    json={"macro_id": macros["Бездеп: на рассмотрение Shift"], "ticket_ids": [sup["id"]]})
    t = get(f"/tickets/{sup['id']}?expand=true")
    check("бездеп из Support → группа Shift, в очереди без ответственного", status == 200 and t["group"] == "Shift" and t["owner_id"] == 1,
          f"HTTP {status}, группа {t['group']}, owner {t['owner_id']}")
    status, _ = api("GET", f"/tickets/{sup['id']}", as_user="vip1@project.com")
    check("VIP не видит бездеп, отправленный в Shift", status in (403, 404), f"HTTP {status}")
    status, _ = api("POST", "/tickets/mass_macro",
                    json={"macro_id": macros["Бездеп одобрен"], "ticket_ids": [sup["id"]]})
    tags = get(f"/tags?object=Ticket&o_id={sup['id']}")["tags"]
    check("Shift одобрил бездеп: тег и заметка", status == 200 and "бездеп-одобрен" in tags, f"HTTP {status}, теги {tags}")
    status, body = api("POST", "/tickets/mass_macro",
                       json={"macro_id": macros["Бездеп одобрен"], "ticket_ids": [tickets[cases[4][3]]["id"]]})
    check("«Бездеп одобрен» нельзя применить вне Shift/VIP", status == 422, f"HTTP {status}")
    # Тип запроса: свой список у группы
    status, wf = api("POST", "/core_workflows/perform", json={
        "event": "core_workflow", "request_id": "ChecksCoreWorkflow.validateWorkflow", "class_name": "Ticket", "screen": "edit",
        "params": {"id": sup["id"], "group_id": str(groups["Shift"])}})
    allowed = (wf.get("restrict_values", {}) if isinstance(wf, dict) else {}).get("request_type")
    check("«Тип запроса» в Shift показывает только запросы Shift", allowed and "Бездеп" in allowed and "Расчёт ставки" not in allowed, f"варианты: {allowed}")

    # 6. Партнёрам
    sport = tickets[cases[2][3]]
    status, _ = api("PUT", f"/tickets/{sport['id']}", as_user="sport1@project.com", json={
        "owner_id": agents["sport"],
        "article": {"body": "Игрок просит пересчитать ставку 12345, коэффициент 2.1", "type": "note", "internal": True}})
    status, _ = api("POST", "/tickets/mass_macro",
                    json={"macro_id": macros["Передать инфо партнёрам и закрыть"], "ticket_ids": [sport["id"]]})
    mail = wait(lambda: [m for m in mailbox("partners@partner.com") if sport["number"] in str(m["Subject"])], timeout=90)
    t = get(f"/tickets/{sport['id']}?expand=true")
    body = mail[-1].get_body(("html", "plain")).get_content() if mail else ""
    check("партнёрам ушло письмо, тикет закрыт", mail and t["state"] == "closed", f"тема: {mail[-1]['Subject'] if mail else '—'}, от {mail[-1]['From'] if mail else '—'}")
    check("в письме партнёрам — заметка агента", "12345" in body, body[:160].replace("\n", " "))

    # 7. История
    hist = get(f"/ticket_history/{kyc['id']}")
    rows = hist.get("history", []) if isinstance(hist, dict) else []
    group_changes = [h for h in rows if h.get("attribute") == "group"]
    check("история: смена группы записана (кто, откуда, куда)", group_changes,
          "; ".join(f"{h.get('value_from')} → {h.get('value_to')} ({h.get('created_by_id')})" for h in group_changes))

    # 8. Дубль и слияние
    dup = f"[{run}] Не приходит выплата (повтор)"
    send_mail("player@gmail.test", "support@project.com", dup, "Пишу повторно.")
    d = wait(lambda: ticket_by_subject(dup))
    if d:
        status, body = api("PUT", f"/ticket_merge/{d[0]['id']}/{sup['number']}")
        t = get(f"/tickets/{d[0]['id']}?expand=true")
        check("дубль сливается с основным тикетом", status == 200 and t["state"] == "merged", f"HTTP {status}, статус {t['state']}")

    failed = [r for r in results if not r[1]]
    print(f"\n{len(results) - len(failed)} из {len(results)} проверок прошли")
    json.dump([{"name": n, "ok": o, "detail": d} for n, o, d in results], open(os.environ.get("OUT", "/tmp/flows.json"), "w"), ensure_ascii=False, indent=1)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
