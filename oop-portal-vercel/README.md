# OOP Portal + real C++ compiler: Vercel Hobby deployment guide

Files: `public/index.html` (the whole portal), `api/run.js` (the only server code), `vercel.json`, `package.json`. No build step, no dependencies.

## 1. Read this first: the compiler quota is the real limit, not Vercel
- **Vercel Hobby (free)** easily fits this app. From Vercel's docs: 1,000,000 function invocations/month, 100 GB transfer/month,
  function max duration 300 s (this app asks for 15 s), 100 deployments/day. Hobby is for non-commercial, personal use; a free class
  study site fits that, but read https://vercel.com/docs/limits/fair-use-guidelines. If you exceed a Hobby limit, Vercel pauses the feature
  until the 30-day window resets (it does not silently bill you on Hobby).
- **Judge0 is NOT free and unlimited.** What I verified from the providers' pages:
  - Judge0 CE on RapidAPI, Basic plan: **$0, hard limit 50 submissions per day**, 1000 requests/hour. Paid plans start at about $27/month
    (2,000/day). That 50/day is shared by ALL your classmates together, so it supports roughly one lab session of a few students, not a class.
    The page lists "submissions related endpoints" as the counted calls; it does not say whether status checks are counted, so set `JUDGE0_WAIT=true`
    (one call per run) to be safe.
  - Self-hosting Judge0 CE is free software (GPL) with no per-run quota, but it needs a Linux server with Docker that you run, secure and keep updated
    (use v1.13.1 or newer: older versions had critical security flaws). A server may cost money; I have not tested any free host.
  - Other hosted providers (e.g. Sulu) have their own plans; I did not verify their free tiers.
  I have NOT added any paid service. You choose (see the question at the end of the chat).
- When the quota is used up the portal shows: "the compiler service says its request limit is used up" and everything else keeps working.

## 2. Environment variables (Vercel -> Project -> Settings -> Environment Variables)
| Name | Required | Where the value comes from |
|---|---|---|
| `JUDGE0_URL` | yes | RapidAPI: `https://judge0-ce.p.rapidapi.com`. Self-hosted: `https://your-server` (no trailing path). |
| `JUDGE0_HEADERS` | yes if the service needs a key | JSON text. RapidAPI: `{"X-RapidAPI-Key":"<your key>","X-RapidAPI-Host":"judge0-ce.p.rapidapi.com"}` (copy both from the endpoint's code snippet on RapidAPI after you subscribe). Self-hosted with auth enabled: `{"X-Auth-Token":"<token you set in judge0.conf>"}`. |
| `JUDGE0_WAIT` | recommended on RapidAPI free | `true` = one request per run instead of submit+poll. If your Judge0 refuses it, the app falls back to polling by itself. |
| `JUDGE0_LANGUAGE_ID` | optional | Default 54 (C++ GCC). Confirm with `GET <JUDGE0_URL>/languages` (send your headers) and pick the C++ entry you want. |
| `CPU_LIMIT`, `WALL_LIMIT`, `MEM_LIMIT_KB` | optional | Default 3 s, 8 s, 128000 KB. Judge0 rejects values above its own maximums (the portal then tells you to lower them). |
| `RUN_RATE`, `POLL_RATE` | optional | Runs and status checks allowed per IP per minute (default 12 and 240). Lower `RUN_RATE` to protect a small quota. |
Keys live only in Vercel. They are never in index.html. After adding variables, redeploy.

## 3. Deploy on Hobby
1. Create a free account at vercel.com. Put this folder in a GitHub repository (or use the CLI).
2. CLI route: `npm i -g vercel`, then in this folder run `vercel` (answer the prompts, framework "Other"), add the variables above, then `vercel --prod`.
   Dashboard route: Add New -> Project -> import the repo -> set the variables -> Deploy.
3. Open the URL, go to Playground, run Hello World. If you see "not configured" a variable is missing; "rejected credentials" means a wrong key or host.
4. Deployment Protection: if classmates see a Vercel login page, turn off Vercel Authentication for Production in Settings -> Deployment Protection.

## 4. What is verified and what is not
Verified: the request/response format below against Judge0's published API source and docs: `POST /submissions?base64_encoded=true&wait=false` returns
201 `{token}`; `GET /submissions/{token}?base64_encoded=true&fields=...` returns status, stdout, stderr, compile_output, message, time, memory; errors 400
(wait not allowed), 422 (validation), 503 (queue full); `X-Auth-Token` for self-hosted auth; RapidAPI uses `X-RapidAPI-Key` and `X-RapidAPI-Host`; language 54 appears as C++ (GCC) in a Judge0 client's docs.
Tested: the route and the page end to end in a real headless Chrome against a stand-in server that really compiles with g++ (not Judge0 itself).
**Not tested: a real Judge0 endpoint.** Do step 3 above, then confirm Hello World, a `cin` program and a syntax error.
