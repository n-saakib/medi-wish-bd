# Hosted testing: the owner's steps

How to put the testing site on one AWS server and look after it. Follow the steps in order. **The project creates nothing in AWS or GitHub and holds no password: the owner does every step here.**

In the commands, replace these words. Everything else is copied as it is.

| Word | Meaning |
| --- | --- |
| `YOUR_HOSTNAME` | The site's name, such as `1-2-3-4.sslip.io` (step 5) |
| `YOUR_SHA` | The 40-character commit code of a released version (step 6) |
| `YOUR_BUCKET` | The name of the image bucket (step 3) |
| `YOUR_GITHUB_NAME` | Your GitHub user name |

How it works: a visitor reaches Caddy (the web server, ports 80 and 443). Caddy passes `/api/...` and two health addresses to the backend and everything else to the frontend. The database and the frontend are not reachable from outside. All of it is run by one script, [`docker/hosted.sh`](../../docker/hosted.sh).

## 1. Before you start

1. Use a computer you know is clean, not one that has had malware.
2. On it, change your GitHub password and turn on two-step sign-in.
3. Before the newest code is pushed to GitHub, look through the changes to `frontend/package-lock.json`, `backend/pom.xml`, `docker/` and `.github/`.

You should see: nothing in those changes that you did not expect.

## 2. AWS account

1. Create an AWS account on the **free plan**.
2. Turn on two-step sign-in (MFA) for the root user.
3. In the top right corner choose the region **Asia Pacific (Mumbai), `ap-south-1`**.
4. Billing, *Budgets*: create two monthly cost budgets with email alerts, at $10 and at $25.
5. Put a note in your calendar for **month five: upgrade or stop**. The free plan ends after six months or when the credit is used up, about 4.5 months for $100.

You should see: two budgets in the list, and *Mumbai* in the top right corner.

## 3. Image bucket and server role

1. Do steps 1 to 3 of [image storage in S3](image-storage-s3.md) with the namespace `test-hosted`.
2. Create the role of its step 4. Give it that one policy and nothing else.

You should see: a private bucket, and in IAM a role for EC2 with exactly one policy.

## 4. Server

1. EC2, *Security Groups*: create two groups named `server` and `endpoint`, both without inbound rules.
2. Edit `server`: add inbound **HTTP (80)** from anywhere, **HTTPS (443)** from anywhere, and **SSH (22)** with the group `endpoint` as its source. Keep its outbound rule.
3. Edit `endpoint`: delete the default outbound rule and add outbound **TCP 22** with the group `server` as its destination.
4. EC2, *Launch instance*:

   | Setting | Value |
   | --- | --- |
   | Image | Ubuntu Server 24.04 LTS, 64-bit (x86) |
   | Type | `t3.small` |
   | Key pair | Proceed without a key pair |
   | Security group | `server` |
   | Disk | 20 GiB, gp3, encrypted |
   | Credit specification | Standard |
   | IAM instance profile | The role from step 3 |
   | Metadata version | V2 only (token required) |
   | Metadata response hop limit | 2 |

5. VPC console, *Endpoints*, *Create endpoint*, type **EC2 Instance Connect Endpoint**: choose the server's VPC, the security group `endpoint`, and a subnet in the same zone as the server. It [costs nothing extra](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/connect-with-ec2-instance-connect-endpoint.html) when it is in the same zone; one per VPC is enough ([rules](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/eice-security-groups.html)).

You should see: the server *Running*, and the endpoint *Available* after a few minutes.

## 5. Address

1. EC2, *Elastic IPs*: *Allocate*, then *Associate* it with the server.
2. If the address is `1.2.3.4`, your hostname is `1-2-3-4.sslip.io`. Write it down.

Do this before step 6, because the address is built into the site.

You should see: the Elastic IP shown on the server's page.

## 6. Images

The newest `dev` must be on GitHub and its **CI** run must be green, else this step stops at once.

1. On GitHub open the repository, *Actions*, **Release images**, *Run workflow*.
2. Branch `dev`. Type your hostname.
3. Compare the hostname with step 5 before you press *Run*. A wrong one needs a new commit on `dev`.

You should see: after some minutes a green run. Its summary shows the commit SHA, the hostname and two digests. Green means the images were started and tested, and are stored privately. Copy the SHA.

## 7. Read token

The server needs a token to download the private images.

1. GitHub, your picture, *Settings*, *Developer settings*, *Personal access tokens*, **Tokens (classic)** (the registry accepts no other kind).
2. *Generate new token (classic)*: tick only `read:packages`, expiry 90 days.

You should see: the token, once. Keep it until step 8 is done. Do not send it to anybody.

## 8. Prepare the server

**Connecting** (used in every later step too): EC2, the server, *Connect*, *EC2 Instance Connect*, *Connect using a Private IP*, choose the endpoint, user name `ubuntu`. A black terminal opens. A session ends after at most one hour, so start `deploy` and `restore` in a fresh one.

Install Docker:

```bash
sudo apt-get update && sudo apt-get install -y docker.io docker-compose-v2
```

You should see: a lot of text, then the prompt again without an `E:` line.

Sign in to the registry. Paste the token when it asks for the password (nothing is shown while you paste):

```bash
sudo docker login ghcr.io -u YOUR_GITHUB_NAME
```

You should see: `Login Succeeded` (a warning that the password is stored unencrypted on the server is expected).

Unpack the files of the version:

```bash
sudo mkdir -p /opt/medi-wish
sudo docker run --rm --entrypoint tar ghcr.io/n-saakib/medi-wish-bd/backend:YOUR_SHA -C /app/hosted -c . | sudo tar -x -C /opt/medi-wish
ls /opt/medi-wish
```

You should see: `Caddyfile`, `compose.hosted.yaml`, `hosted-journey.ts`, `hosted.env.example`, `hosted.sh` and `postgres-init.sh`.

Prepare the server. This adds swap space, the folders and the settings file with new random passwords:

```bash
sudo bash /opt/medi-wish/hosted.sh prepare YOUR_HOSTNAME YOUR_BUCKET
```

You should see: `Prepared /etc/medi-wish/hosted.env. Next: bash hosted.sh deploy <sha>`. The passwords are never shown. Do not copy that file anywhere.

## 9. First deployment

```bash
sudo bash /opt/medi-wish/hosted.sh deploy YOUR_SHA
```

You should see: downloads and container lines, then `liveness 200 - pass`, `readiness 200 - pass`, `home 200 - pass`, `metrics 404 - pass`, and two lines that begin with `backend sha256:` and `frontend sha256:`. The first certificate can take some minutes; the check waits up to five minutes without printing anything.

A line `STOPPED at: ...` names the step and says what to do. See also the table in step 14.

**Only on this first deployment:** if `STOPPED at: migration` comes again when you repeat the command (login refused, or waiting for a lock), delete the empty database and start again. This erases the database, so never do it once the site holds data.

```bash
sudo docker rm -f medi-wish-hosted-postgres-1
sudo docker volume rm medi-wish-hosted_postgres-data
sudo bash /opt/medi-wish/hosted.sh deploy YOUR_SHA
```

## 10. First Admin

The site opens in Bangla. Press **English** in the top bar; the button names below are the English ones.

1. Open `https://YOUR_HOSTNAME/register` and create your account with a strong password that you use nowhere else. The site is open to everybody.
2. Run (the site stops for a short while):

   ```bash
   sudo bash /opt/medi-wish/hosted.sh admin YOUR_ADMIN_USERNAME
   ```

   `YOUR_ADMIN_USERNAME` is the username you just registered.

You should see: a log line with `First-Admin provisioning provisioned`, and the site starting again. `refused: ...` in that line means no Admin was made; it names the reason. It works once only.

3. Sign out and sign in again.

You should see: the staff pages.

## 11. Test data and journey

1. Open `https://YOUR_HOSTNAME/staff/categories`, *Add category*, name it exactly `Journey test`, *Save*.
2. On your computer, save these two lines as a text file named `journey.csv`:

   ```text
   id,version,kind,name,brandName,genericName,dosageForm,manufacturer,category,saleUnit,description,requireValidation,active,sellingPrice,mrp
   ,,MEDICINE,Journey Test Tablet,Synthetic,Syntheticol,Tablet 10 mg,Synthetic Care,Journey test,Strip of 10 tablets,,false,true,100.00,
   ```

3. Open `https://YOUR_HOSTNAME/staff/products/import`, choose the file, then *Import 1 row*. **Import it only once:** a second import makes a second product with the same name and the journey fails (make the extra one inactive).

   You should see: `Import complete: 1 new, 0 updated.`

4. In the server terminal:

   ```bash
   sudo bash /opt/medi-wish/hosted.sh journey
   ```

You should see: `health`, `product`, `fee`, `register`, `sign in`, `cart`, `order`, `read back` and `refused`, each ending in `- pass`. Each run adds one test user and one test order. It can run about 20 times in 10 minutes.

## 12. Check from outside

The server's own check does not test the public address. From a phone on mobile data (not your home Wi-Fi) and from a laptop:

| Open | You should see |
| --- | --- |
| `https://YOUR_HOSTNAME` | The shop, with no certificate warning |
| `http://YOUR_HOSTNAME` | It changes to `https://` |
| `https://YOUR_HOSTNAME/actuator/health/readiness` | `{"status":"UP"}` |
| `https://YOUR_HOSTNAME/actuator/metrics` | Not found (error 404) |

Then go through the list in step 19.

## 13. A new version

1. Do step 6 again for the newer commit, with the same hostname.
2. In a fresh session:

   ```bash
   sudo bash /opt/medi-wish/hosted.sh deploy YOUR_SHA
   ```

The site is down for a few minutes. The script first saves a copy of the database (a *dump*), then updates the database, then starts the new version.

You should see: the same `- pass` lines as in step 9. The newest three dumps are kept.

## 14. Going back and recovering

| You want | Command | What happens |
| --- | --- | --- |
| The previous program, same data | `sudo bash /opt/medi-wish/hosted.sh rollback` | Safe only when the newer version's database change only added things. Only a version that passed its check since the last restore can be chosen; `rollback YOUR_SHA` chooses one |
| The program **and** data as saved before a deployment | `sudo bash /opt/medi-wish/hosted.sh restore` | **Everything newer than the dump is lost.** It lists the dumps, takes the newest one and waits until you type `RESTORE`. `restore FILE_NAME` takes another one |

After a restore, `rollback` has no earlier version until you deploy again. Before it restores, the script saves the present data as a `before-restore-...dump` file. These are never deleted and never chosen by themselves; remove old ones yourself with `sudo rm /var/lib/medi-wish/dumps/FILE_NAME`.

You should see: the `- pass` lines at the end.

**After a stop or a lost session.** Find the last `STOPPED at:` name, or what the script was doing when the session ended. The commands in the table mean `sudo bash /opt/medi-wish/hosted.sh <command>`.

| It stopped | State now | Run next | Result |
| --- | --- | --- | --- |
| `deploy`: checking the settings, getting the images, unpacking, starting PostgreSQL | The running site is unchanged | `deploy YOUR_SHA` | Normal run |
| `deploy`: stopping the site, dumping the database | Site down, data unchanged | `deploy YOUR_SHA`, or `start` | Normal run, or the old version starts |
| `deploy`: migration (failed or cut off) | Site down, database maybe half changed, a dump from just before | `restore` (`deploy`, `rollback`, `start` and `admin` refuse) | Old data and version return |
| `deploy`: migration, on the first deployment | No dump yet | `deploy YOUR_SHA` | It migrates again; there is no data to lose |
| `deploy`: starting the site, or checking with a site that does not work | New version, not yet accepted | `deploy YOUR_SHA` again; or `rollback`; or `restore FILE_NAME` with the dump whose name ends in the earlier SHA (plain `restore` is right only if you did not run `deploy` a second time) | Runs again; or the earlier program with the data kept; or earlier program and data |
| `deploy`: checking, and only the certificate is missing | Site runs, not yet accepted | Wait, then `check` | Accepted |
| `deploy`: tidying up | Site runs, old dumps kept | Nothing | Normal |
| `rollback`, before the site was stopped or while stopping | Data and version unchanged | `rollback` again, or `start` | Normal |
| `rollback`: starting the site, checking | The older version is chosen | `start` | It starts |
| `restore`, before loading the dump | Database unchanged, site maybe down | `restore` again; or `start`, unless you came from a failed migration | Normal |
| `restore`: loading the dump | Database half loaded | `restore FILE_NAME` with the same file | Data restored |
| `restore`: starting the site, checking | Data restored, site maybe down | `start` | It starts |
| `admin` | Site maybe down, Admin maybe not made | `start`, then `admin` again | If the first run had worked, the second says `refused` and the site is up |

To see the dump names without restoring: `sudo ls /var/lib/medi-wish/dumps`. Do not run two commands of the script at the same time.

## 15. If the certificate does not come

HTTPS does not open and `deploy` stops at `checking the site`, although the containers run. See why:

```bash
sudo docker logs medi-wish-hosted-caddy-1
```

Let's Encrypt gives [50 new certificates per registered domain in 7 days](https://letsencrypt.org/docs/rate-limits/). `sslip.io` is not on the Public Suffix List (checked 2026-12-26), so all its users share one limit, raised to an unknown number. Caddy tries again by itself, with pauses of up to a day. Renewals are not limited, so keep the server's certificate (see the warning in step 17).

The fallback is the same address under `nip.io` (`1-2-3-4.nip.io`). Change the name in the settings file, then build images for it from a **newer** commit (step 6) and deploy them:

```bash
sudo sed -i 's/^MEDI_WISH_HOST=.*/MEDI_WISH_HOST=YOUR_HOSTNAME/' /etc/medi-wish/hosted.env
sudo bash /opt/medi-wish/hosted.sh deploy YOUR_SHA
```

Versions built for the old name are refused by `rollback` and `restore` while the new name is set. Your own domain, later, ends this problem.

## 16. Messages

No SMS or email is sent. Each message is a file in `/var/lib/medi-wish/messages`, deleted after 7 days:

```bash
sudo ls -l /var/lib/medi-wish/messages
```

`sudo cat /var/lib/medi-wish/messages/FILE_NAME` reads one. The files can contain guest passwords and phone numbers, so **use only invented people** on the testing site.

## 17. Now and then

- **Monthly:** `sudo apt-get update && sudo apt-get upgrade -y`, then `sudo reboot`. The site comes back by itself.
- **Every 90 days:** make a new token (step 7) and run `docker login` again (step 8).
- **Disk:** `df -h /`. Above 70 %, run `sudo docker image prune -a` (a later `rollback` then downloads the images again).

**Never run `docker compose down -v`.** It deletes the database and the certificate.

## 18. Full health (Admin only)

The full health answer is not public. On the server you can read it as your Admin. Paste each block **alone**, and wait for it before the next. The password stays hidden and is not saved in the command history.

```bash
read -r -p 'Admin username: ' adminName
```

```bash
read -r -s -p 'Password: ' adminPassword; echo
```

```bash
token=$(printf '%s' "$adminPassword" \
  | python3 -c 'import json,sys; print(json.dumps({"identifier": sys.argv[1], "password": sys.stdin.read()}))' "$adminName" \
  | curl -sS -H 'Content-Type: application/json' --data-binary @- http://127.0.0.1:18080/api/auth/login \
  | python3 -c 'import json,sys; print(json.load(sys.stdin).get("accessToken", ""))')
printf 'Authorization: Bearer %s\n' "$token" | curl -sS -H @- http://127.0.0.1:18080/actuator/health; echo
unset adminName adminPassword token
```

You should see: a long answer with `"status"` and `"components"` (database, operations and more). `AUTHENTICATION_REQUIRED` instead means the name or password was wrong; after five wrong tries, wait 10 minutes.

## 19. Hosted checks

These are Ticket 57's checks on the real server. Note the result of each.

| Check | How | Pass |
| --- | --- | --- |
| Certificate (E2E-57-50) | Step 12, phone and computer | A public certificate, no warning; `http` changes to `https` |
| Open ports (E2E-57-51) | The command under this table, on a Windows computer | `True` for 80 and 443 only |
| Journey (E2E-57-52) | Step 11, then step 12 | All pass |
| Browser order (E2E-57-53) | By hand: register, sign in, place an order | It works |
| Bucket role (E2E-57-54) | Step 7 of [image storage in S3](image-storage-s3.md); open the role in the IAM console | Every result of that step; the role has only the bucket policy |
| Pictures (E2E-57-55) | Open a product page with a picture, then remove the picture | It shows; within 60 seconds it is gone |
| Visitor address (E2E-57-56) | At home, enter a wrong password six times for one made-up name; then once on a phone on mobile data for the same name | At the sixth try home sees *Too many attempts*; the phone only sees that the sign-in failed |
| Diagnostics (E2E-57-57) | Step 18; then `https://YOUR_HOSTNAME/actuator/health` from your computer | Full answer on the server; not found from outside |
| Restart and release (E2E-57-58) | `sudo reboot`; later deploy a second version, `rollback`, then `deploy` it again. Make one message file old with `sudo touch -d '8 days ago' /var/lib/medi-wish/messages/FILE_NAME`, then `sudo systemd-tmpfiles --clean` | Everything returns by itself; `swapon --show` lists `/swapfile`; data intact; only the old message is removed |
| Size (E2E-57-59) | `free -h` and `sudo docker stats --no-stream` when idle, during `for i in 1 2 3 4 5 6 7 8 9 10; do sudo bash /opt/medi-wish/hosted.sh journey; done`, and a day later; *CPUCreditBalance* in the EC2 monitoring tab | No steady swapping, no killed container, credits recover. Otherwise choose a bigger server |

The port check, in PowerShell:

```powershell
22,80,443,3000,5432,8080,18080 | ForEach-Object { "$_ " + (Test-NetConnection YOUR_HOSTNAME -Port $_ -WarningAction SilentlyContinue).TcpTestSucceeded }
```
