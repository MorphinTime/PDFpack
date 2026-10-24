### How to Access the Workstation

| Parameter | Value |
| :--- | :--- |
| **URL** | `http://localhost:80` (or `http://localhost:3000`) |
| **Default Passkey** | `pdfpack2026` |
| **Configuration File** | [`.env`](file:///Users/janakrathod/AppDev/PDFpack/.env) (`APP_ACCESS_PASSWORD=...`) |

### How to Change the Password Anytime
Open [`.env`](file:///Users/janakrathod/AppDev/PDFpack/.env) and change:
```ini
APP_ACCESS_PASSWORD=YourCustomSecretPassword123!
```
Then restart the containers:
```bash
docker compose up -d frontend api
```