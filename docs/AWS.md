# Running Surge on AWS (one EC2 instance)

**Status: written and checked, not applied.** Nobody has run this guide on a real AWS account. What was checked: every AWS fact below was read on AWS's own pages on 2026-12-01 (each has a link), `compose.aws.yaml` renders with `docker compose config`, both policy files parse, and the code change (`S3_CREDENTIALS=instance-role`) has unit tests. What was not checked: the AWS console steps, the IAM role at runtime, SES delivery. Treat the first run as the test, and fix this guide where it is wrong.

This guide builds on [DEPLOY.md](DEPLOY.md): one VM, Docker Compose, `compose.prod.yaml`, TLS from Let's Encrypt. Read that first. Here only the AWS parts change.

**Prerequisite:** Docker Compose 2.24.4 or newer (`docker compose version`). `compose.aws.yaml` uses the `!override` tag, which an older Compose rejects with an error.

## What changes compared to DEPLOY.md

| DEPLOY.md | On AWS |
|---|---|
| any VM | one EC2 instance, with a security group and an Elastic IP |
| S3 keys of an IAM user in `docker/secrets/` | no keys at all: the instance's IAM role (`S3_CREDENTIALS=instance-role`) |
| any SMTP provider | Amazon SES over SMTP |
| `compose.yaml` + `compose.prod.yaml` | add `compose.aws.yaml` |

Everything else (secrets, `.env`, TLS, backups, checks) is as in DEPLOY.md.

## 1. The instance

### Which instance types are free

AWS changed its Free Tier in 2025. For a new account it is now credits, not 750 hours a month:

- You get USD 100 in credits at sign-up and can earn up to USD 100 more. The free plan ends after 6 months or when the credits are used up, whichever is first. Then the account closes (the data is kept 90 days) unless you upgrade to a paid plan. Sources, checked 2026-12-01: [Free Tier usage for Amazon EC2](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-free-tier-usage.html), [Choosing a plan](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier-plans.html).
- The instance types marked Free Tier eligible: `t3.micro`, `t3.small`, `t4g.micro`, `t4g.small`, `t8i.micro`, `t8i.small`, `t9g.micro`, `t9g.small`, `c7i-flex.large`, `m7i-flex.large` (same EC2 page, checked 2026-12-01). The list for your account can differ: `aws ec2 describe-instance-types --filters Name=free-tier-eligible,Values=true` prints it.

### Which one fits

Memory of the candidates, from AWS's [general purpose](https://docs.aws.amazon.com/ec2/latest/instancetypes/gp.html) and [compute optimized](https://docs.aws.amazon.com/ec2/latest/instancetypes/co.html) instance type pages, checked 2026-12-01:

| Type | Memory | vCPU |
|---|---|---|
| `t3.small` | 2 GiB | 2 |
| `c7i-flex.large` | 4 GiB | 2 |
| `m7i-flex.large` | 8 GiB | 2 |

The `micro` sizes have less memory than `small`. I did not look up the Graviton (`t4g`, `t9g`) and `t8i` sizes, and the guide assumes x86_64: the images are built for the machine you build on.

The arithmetic, for the platform without the observability overlay (`--profile core --profile platform`):

- **Sum of the Compose `mem_limit` values: 12,288 MiB (12 GiB).** That is the ceiling, not the use: mysql 768, redis 256, redis-edge 256, kafka 768, rabbitmq 512, elasticsearch 1,280, config-server 512, discovery 512, auth 768, payment 512, catalog 768, booking 2,048, notification 768, gateway 2,048, web 512. The init containers (`kafka-init`, `es-init`) exit and are not counted.
- **Measured use**, from `docker stats --no-stream` on a Windows laptop with Docker Desktop (about 11.5 GiB for the Docker VM). The stack was started with `compose.dev.yaml`, then the smoke test ran (10 of 10 passed):

  | Moment | All containers | Minus Mailpit, S3Mock and the smoke container |
  |---|---|---|
  | all healthy, before smoke | 5,576 MiB | 5,357 MiB |
  | during smoke | 5,873 MiB | 5,582 MiB |
  | right after smoke | 5,861 MiB | **5,631 MiB (about 5.5 GiB)** |

  The dev overlay adds Mailpit and S3Mock. AWS runs neither (SES and S3 replace them), so they are subtracted. After smoke the biggest users were elasticsearch 1.1 GiB, booking 724 MiB, gateway 603 MiB, catalog 489 MiB, notification 483 MiB, mysql 479 MiB and auth 436 MiB. The Linux host also needs memory for the kernel, Docker, page cache and sshd, which `docker stats` does not show. This was a smoke run, not the 10,000-buyer load test.
- **Verdict:**
  - `t3.small` (2 GiB) and `c7i-flex.large` (4 GiB) are below the measured 5.5 GiB. They do not fit.
  - `m7i-flex.large` (8 GiB) is the only free-tier type above it, with about 2.5 GiB left for the host and for bursts. Choose it. It is below the 12 GiB limit sum, so a heavy burst (the load test) could make the kernel kill a container. Do not run the load test on it. A 2 GiB swap file is a cheap safety net.
  - If your account's free list does not include `m7i-flex.large`, use a paid instance with 8 GiB or more. Do not squeeze the stack onto 4 GiB.
- **Disk:** 30 GiB `gp3` (a Free Tier eligible volume type, per the EC2 page above). Images, MySQL, Kafka and Elasticsearch data fit.

Use Amazon Linux 2023 (it has IMDSv1 off by default, per [Transition to IMDSv2](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/instance-metadata-transition-to-version-2.html), checked 2026-12-01) or Ubuntu LTS, then follow DEPLOY.md section 1 to install Docker.

## 2. Network: security group and Elastic IP

Create one security group for the instance:

| Direction | Port | Source |
|---|---|---|
| inbound | 80 (TCP) | `0.0.0.0/0` (Let's Encrypt's HTTP-01 challenge and the redirect to https) |
| inbound | 443 (TCP) | `0.0.0.0/0` |
| inbound | 22 (TCP) | **your own IP only**, `<your-ip>/32` |
| outbound | all | default (image pulls, Let's Encrypt, SES, S3) |

Nothing else is open. `compose.prod.yaml` publishes only 80 and 443 on the host anyway, and the security group is the second lock. If your IP changes, edit the 22 rule in the console. Do not open 22 to the world.

Allocate an **Elastic IP** and associate it with the instance, then point your domain's A record at it. Without one, the public address changes whenever the instance stops, and the certificate and DNS break. AWS charges for every public IPv4 address, in use or idle: USD 0.005 per hour each, with no free allowance listed ([VPC pricing](https://aws.amazon.com/vpc/pricing/), checked 2026-12-01). Release the address when you tear down.

## 3. The IAM role for S3 (no keys on disk)

On AWS, notification-service does not need an access key. The instance gets a role, and the AWS SDK reads short-lived credentials from the instance metadata service. Set `S3_CREDENTIALS=instance-role` (`compose.aws.yaml` does this). In that mode the production guard no longer asks for real keys. The rest of the guard still applies:

- a public deployment still refuses a plain `http://` endpoint;
- with `S3_CREDENTIALS=static` (the default) the guard still refuses the placeholder keys;
- any other value stops the service at startup, and the message names `S3_CREDENTIALS`.

Steps:

1. Create the role in IAM: trusted entity "AWS service", use case "EC2". Attach **only** the policy in [`aws/instance-role-policy.json`](aws/instance-role-policy.json), after you replace `BUCKET` (twice) with your bucket name. Put the role on the instance as its instance profile.
2. The policy has two statements:
   - `s3:PutObject` and `s3:GetObject` on `arn:aws:s3:::BUCKET/tickets/*`. The service writes and reads the PDFs as `tickets/<orderId>.pdf` (`TicketStore.key`), and nowhere else.
   - `s3:ListBucket` on `arn:aws:s3:::BUCKET` (the bucket itself, no prefix).

   There is no `CreateBucket` and no `*` action. You create the bucket yourself (section 4), as DEPLOY.md says.

### Why `ListBucket` is there

Two places in the code need it. AWS's own pages confirm both (checked 2026-12-01):

- **Startup check.** `S3Config.ticketBucket` calls `HeadBucket` and fails startup on anything but 404. AWS: "To use this operation, you must have permissions to perform the `s3:ListBucket` action" ([HeadBucket](https://docs.aws.amazon.com/AmazonS3/latest/API/API_HeadBucket.html)). Without it the answer is 403 and the service would not start.
- **A missing ticket.** `TicketStore.get` turns only `NoSuchKeyException` (a 404) into "no PDF yet". AWS: if the object does not exist, S3 answers 404 Not Found when you have `s3:ListBucket`, and 403 Access Denied when you do not ([GetObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html)). Without `ListBucket`, a ticket that is not yet written would look like an error instead of "not found".

The statement is on the bucket ARN, so the role can list key names but still read and write only under `tickets/`.

### IMDSv2 and containers

The AWS SDK runs inside a container, one network hop behind the instance. By default the metadata service sends its token response with a hop limit of 1, so a container cannot receive it. AWS: "By default, the response to `PUT` requests has a response hop limit (time to live) of `1` at the IP protocol level. If you need a bigger hop limit, you can adjust it ... for example, you might need a bigger hop limit for backward compatibility with container services running on the instance" ([IMDS how it works](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/instance-metadata-v2-how-it-works.html), checked 2026-12-01). AWS does not name a number for containers on that page, so the 2 below is this guide's choice: one extra hop for the container's virtual network. Require IMDSv2 and set the hop limit to 2:

```bash
aws ec2 modify-instance-metadata-options --instance-id <your-instance-id> \
  --http-tokens required --http-put-response-hop-limit 2 --http-endpoint enabled
```

The change applies at once, with no restart.

**What the hop limit of 2 costs.** It lets every container on a non-internal Docker network fetch the role's credentials, not only notification-service: `web` (network `public`) and `auth-service` (network `egress`) as well. With static keys only notification-service held them. The role's policy is the limit (S3 on one prefix, nothing else), and a rule in the host's `DOCKER-USER` iptables chain that drops container traffic to 169.254.169.254 from every container but notification-service would narrow it. The guide does not add that rule.

**Stolen credentials work elsewhere.** The role's credentials are issued to the instance, but a copy that leaves it (SSRF, or one of those containers) works from anywhere until it expires. AWS documents the condition keys `aws:Ec2InstanceSourceVpc` and `aws:Ec2InstanceSourcePrivateIPv4` to tie use to where the credentials were delivered ([IAM condition keys](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_policies_condition-keys.html), checked 2026-12-01). The private IP key must not be used alone in an `Allow`, and `aws:SourceVpc` exists only on requests through a VPC endpoint, so using them here means adding an S3 VPC endpoint. This guide does not. Or choose "V2 only" and hop limit 2 when you launch the instance. AWS SDK for Java 2.x supports IMDSv2 from version 2.10.21 (the same IMDS page). `DefaultCredentialsProvider` is part of the SDK module Surge already uses, so no new dependency.

To check: `docker compose ... logs notification-service` shows a normal start, and a ticket email links to a PDF that downloads.

## 4. The bucket

1. Create a **general purpose** bucket in the region you set in `S3_REGION` (default `ap-south-1`). Bucket names are global, so pick a unique one.
2. **Block Public Access: all four settings on** (`BlockPublicAcls`, `IgnorePublicAcls`, `BlockPublicPolicy`, `RestrictPublicBuckets`). AWS recommends all four, for the account and for each bucket ([Blocking public access](https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html), checked 2026-12-01).
3. **Default encryption.** Since 5 January 2023 S3 encrypts every new object with SSE-S3 (AES-256) at no extra cost, and you cannot turn it off ([Default encryption FAQ](https://docs.aws.amazon.com/AmazonS3/latest/userguide/default-encryption-faq.html), checked 2026-12-01). There is nothing to switch on. SSE-KMS is your choice if you want key audit, but it needs KMS rights that the role policy above does not give.
4. **Versioning on**, as in DEPLOY.md.
5. **Bucket policy:** paste [`aws/bucket-policy.json`](aws/bucket-policy.json) (replace `BUCKET` twice). It denies every request that does not use TLS (`aws:SecureTransport` is false). The SDK uses HTTPS when `S3_ENDPOINT` is blank, so the service is not affected. The policy is a deny, so Block Public Access has nothing to object to.

## 5. Mail through Amazon SES

Mail needs no new setting. `compose.prod.yaml` already reads `MAIL_HOST`, `MAIL_PORT`, `MAIL_USERNAME` and `MAIL_FROM` from `.env` and the password from `docker/secrets/mail_password`, with SMTP AUTH and STARTTLS on. Point those at SES:

- `MAIL_HOST=email-smtp.ap-south-1.amazonaws.com` and `MAIL_PORT=587` (STARTTLS). The Mumbai endpoint is on AWS's [SES endpoint list](https://docs.aws.amazon.com/general/latest/gr/ses.html), checked 2026-12-01. Use the endpoint of the region where you verify your domain. Not every region has an SMTP endpoint.
- `MAIL_USERNAME` and `mail_password` are **SES SMTP credentials**, not your AWS access keys ([SMTP credentials](https://docs.aws.amazon.com/ses/latest/dg/smtp-credentials.html), checked 2026-12-01). In the SES console open "SMTP settings", then "Create SMTP credentials", and copy the user name and password when they are shown (you cannot see them again). They are per region. Write the password with `sudo docker/set-secret.sh mail_password`, never on a command line.
- `MAIL_FROM` must be on an identity you verified in SES (your domain, with its DKIM records). AWS: even in production you still verify every "From" address.

**The sandbox.** A new SES account starts in the sandbox, per region. There you can send only **to** verified addresses, at most 200 messages per 24 hours and 1 per second ([Request production access](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html), checked 2026-12-01). For a first test, verify your own address and sign up with it. For real users, request production access in the console (mail type "Transactional"). AWS gives a first answer within 96 hours (same page). Until then, ticket emails to anyone else are rejected. Use port 587, not 25: EC2 throttles port 25 by default ([SMTP credentials](https://docs.aws.amazon.com/ses/latest/dg/smtp-credentials.html)).

## 6. Start it

On the instance, with the repository and DEPLOY.md sections 1 to 4 done. Do not write `s3_access_key` and `s3_secret_key`: this overlay does not mount them.

Besides the settings in DEPLOY.md, `.env` needs `S3_BUCKET`, `S3_REGION` and the SES settings:

```bash
MAIL_HOST=email-smtp.<region>.amazonaws.com
MAIL_PORT=587
MAIL_USERNAME=<SES SMTP user name>
```

Check the overlay first, without starting anything:

```bash
docker compose -f compose.yaml -f compose.prod.yaml -f compose.aws.yaml \
  --profile core --profile platform config -q && echo ok
```

Then start it:

```bash
docker compose -f compose.yaml -f compose.prod.yaml -f compose.aws.yaml \
  --profile core --profile platform up -d --build --wait
```

Never add `compose.dev.yaml`: Mailpit would show every email, and S3Mock accepts any key.

`compose.aws.yaml` sets `S3_ENDPOINT` to blank and `S3_CREDENTIALS=instance-role` on notification-service. It also replaces that service's secrets list with the one in `compose.yaml` minus the two S3 key files, plus `mail_password`. If you add a secret to notification-service in `compose.yaml`, add it to that list too.

## 7. Cost, and what to switch off

- **Credits pay for it** while they last: USD 100 on sign-up plus up to USD 100 more, for at most 6 months (section 1). I did not record instance prices. Look up `m7i-flex.large` on [EC2 On-Demand pricing](https://aws.amazon.com/ec2/pricing/on-demand/) before you start, and set a budget alert in Billing.
- **What runs all day:** the instance hours, the 30 GiB volume, the Elastic IP (USD 0.005 per hour), S3 storage and requests (small for ticket PDFs) and SES sending.
- **Stopping the instance** ends the instance hours. The volume and the Elastic IP still cost, and the data stays.
- **Do not leave the free plan to run out unattended.** The account then closes, and the data is deleted after 90 days.
- Keep the observability overlay off here. It needs more memory than the 8 GiB leaves.

## 8. Tear everything down

In this order, so nothing keeps billing:

1. On the instance: `docker compose -f compose.yaml -f compose.prod.yaml -f compose.aws.yaml --profile core --profile platform down -v`. The `-v` deletes the data volumes (orders, users). Take a backup first if you want to keep them (DEPLOY.md).
2. Empty the S3 bucket, including **all object versions and delete markers** (versioning is on), then delete the bucket.
3. Terminate the instance. Check that its volume is gone too (the root volume is deleted on termination by default).
4. **Release the Elastic IP.** An idle address is still charged.
5. Delete the security group, the IAM role and instance profile, and the SES SMTP IAM user and identity.
6. Remove the DNS A record, or it points at an address that may go to someone else.
7. In Billing, check the next day that no resource is still listed.
