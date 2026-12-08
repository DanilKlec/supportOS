# Свой сервер Zammad

`install.sh` ставит официальный стек [zammad-docker-compose](https://github.com/zammad/zammad-docker-compose)
(Zammad, PostgreSQL, Elasticsearch, Redis, Memcached, ежедневные бэкапы) и Caddy, который сам получает
и продлевает сертификат Let's Encrypt.

## Сервер

- Ubuntu 22.04 или 24.04 (amd64 или arm64), минимум 2 vCPU и 8 ГБ памяти, диск от 50 ГБ.
  Бесплатно подходит Oracle Cloud Always Free: VM.Standard.A1.Flex, 4 OCPU, 24 ГБ.
  Платно: Google Cloud `e2-standard-2` или любой VPS с 8 ГБ.
- Открыты порты 80 и 443 (в Google Cloud — галочки «Allow HTTP traffic» и «Allow HTTPS traffic» у ВМ;
  в Oracle Cloud — правила Ingress 0.0.0.0/0 TCP 80 и 443 в Security List подсети, iptables скрипт открывает сам).
- Статический внешний IP, чтобы адрес не менялся после перезапуска ВМ.
- Если есть свой домен, A-запись домена должна указывать на IP сервера до запуска скрипта.

## Установка

В SSH-окне сервера:

```bash
curl -fsSL https://raw.githubusercontent.com/DanilKlec/supportOS/main/deploy/zammad/install.sh -o install.sh
sudo bash install.sh                                   # адрес вида zammad.<ip>.sslip.io
sudo bash install.sh tickets.example.com admin@example.com   # или свой домен
```

Первый запуск занимает 5–15 минут. Повторный запуск обновляет стек и не трогает данные.

## После установки

1. Открыть адрес из вывода скрипта, пройти мастер: создать администратора и организацию.
2. Профиль → Токены доступа: создать токен с правами `ticket.agent`, `admin.user`, `admin.group`.
3. В SupportOS: Админка → Zammad, указать новый адрес и токен, сохранить, нажать «Проверить».
   При смене адреса SupportOS удаляет копию тикетов старого сервера и связи групп с командами,
   а при следующей синхронизации создаёт группы команд на новом сервере.
4. Создать новый секрет вебхука в SupportOS, затем в Zammad: Настройки → Вебхуки (адрес и секрет из SupportOS)
   и триггер «SupportOS: синхронизация» на этот вебхук.

## Обслуживание

```bash
cd /opt/zammad
docker compose ps            # состояние
docker compose logs -f zammad-railsserver
sudo bash install.sh <тот же домен>   # обновление
```

Бэкапы базы и файлов складывает сервис `zammad-backup` в том `zammad-backup`.

## На своём компьютере (Windows)

`start-local.ps1` запускает Zammad в Docker Desktop без Elasticsearch и публикует его через
бесплатный туннель Cloudflare (адрес `*.trycloudflare.com`, без аккаунта и домена).
Компьютер должен быть включён, а адрес меняется при каждом перезапуске туннеля:
после перезапуска впишите новый адрес в SupportOS (Админка → Zammad) и в вебхук Zammad.

```powershell
powershell -ExecutionPolicy Bypass -File start-local.ps1
```
