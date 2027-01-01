### How to Access the Workstation

| Parameter | Value |
| :--- | :--- |
| **URL** | `http://localhost:80` (or `http://localhost:3000`) |
| **Default Access Secret** | Set via `APP_ACCESS_PASSWORD` in `.env` (template placeholder: `CHANGE_ME_STRONG_ACCESS_PIN`) |
| **Configuration File** | [`.env`](../.env) (`APP_ACCESS_PASSWORD=...`) |

### How to Change the Password Anytime

Open [`.env`](../.env) and change:

```ini
APP_ACCESS_PASSWORD=YourCustomSecretPassword123!
```

Then restart the containers:

```bash
docker compose up -d frontend api
```
