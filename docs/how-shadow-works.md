# How Shadow works

Shadow sends an assistant to your Bridge meetings. You plan a meeting once. At the right time, Shadow opens a browser on a server, enters the meeting for you with the microphone and camera off, and leaves at the end. Your own laptop can be closed.

**Our example:** a "Daily standup" on Bridge, every weekday from 10:00 to 10:30.

## 1. The whole flow

```
 YOU                          SHADOW (on a server)                      BRIDGE

 1. Give your Bridge token -> tests it in a hidden browser ----------> "Who is this?"
                              saves it locked (encrypted)

 2. Plan the standup -------> saves the plan

    (close your laptop)

 3.                 09:50     tests the token again -----------------> still works?

 4.                 10:00     opens a hidden browser ----------------> enters the meeting

 5.                 to 10:30  looks at the page every 2 seconds -----> still inside?

 6.                 10:30     leaves and closes the browser ---------> assistant is gone

 7. See the result <--------- "Call completed"
```

## 2. Who does what

Shadow has three parts that run all the time. Think of a small office:

| Part | In the office | Its job |
|---|---|---|
| **API** | The reception desk | Talks to you. Takes your token and your plans, and shows you the results. |
| **Redis** | The alarm clock and the message tray | Holds short tasks until their exact time, then hands them to the worker. Also carries news back to your screen. |
| **Worker** | The person who goes to the meeting | Works in the background. Opens the browser, enters, watches and leaves. |

```
 you <--> API --> saved plan --> worker <--> hidden browser <--> Bridge
           ^                       ^
           |                       |
           +-------- Redis --------+
              alarms and messages
```

**Why is the worker separate from the API?** A meeting can last an hour. The API must answer you quickly, so it cannot sit in a meeting. This way the app stays fast, and a problem in one part does not stop the other.

## 3. What happens when you give your token

A **token** is a long secret text that works like an entry card. Bridge sees it and knows which account it belongs to. Shadow does not need your Bridge password.

```
 1. Does it look right?       wrong shape or expired --> refused at once
          |
 2. Open a hidden browser on the server
          |
 3. Put the token where Bridge normally keeps a signed-in user's token
          |
 4. Open the Bridge website
          |
 5. Read the page: does Bridge show a signed-in account?
          |
     yes  |  no --> you see an error, and nothing is saved
          v
 6. Close the browser, lock (encrypt) the token and save it --> "Connected"
```

- **The test is real.** Shadow does not only look at the token. It signs in to Bridge with it and checks that Bridge accepts it.
- **The test does not enter any meeting.** It only opens the Bridge website and closes it again.
- **It is quick.** If there is no answer after 18 seconds, Shadow stops and tells you.
- **The token stays private.** Afterwards the app shows only a hidden form of the account name, such as `AG***01`.

Shadow tests the token **again 10 minutes before every meeting**. If it has expired, you get an alert and still have time to give a new one.

## 4. How it joins on time

Nobody clicks anything at 10:00. This is what happens instead:

```
 every 15 seconds   the worker wakes up by itself
                    worker asks: "What starts in the next 20 seconds?"

 09:59:45           worker finds the standup, 15 seconds left
                    worker tells Redis: "Remind me at exactly 10:00:00"

 10:00:00           Redis: "Now!"
                    worker checks the plan one last time, then opens the browser
```

**Why look again every 15 seconds and not set one alarm on Monday for the whole week?** Because plans change. If you move, pause or delete the meeting, the next look simply finds the new plan. There is no old alarm to remove.

**How exact is it?** The work starts at 10:00:00 and never earlier. The browser then needs a moment to open and load Bridge, so the assistant appears shortly after 10:00.

**What if Shadow was switched off at 10:00?** If it is back within 5 minutes, it joins late. After that, it skips the meeting and tells you.

## 5. How the browser works on a server

A server has no screen, but it can still run a browser. Shadow uses **Chromium**, the browser that Chrome is built on, in **headless** mode. This means that it runs normally but shows no window. A tool called **Playwright** controls it: it opens pages, reads them and clicks, as a person would.

**Entering the meeting:**

1. The worker opens a new, empty browser.
2. It puts in your token, so Bridge sees a signed-in user.
3. It opens Bridge and checks which account is signed in.
4. It opens your meeting link. This takes the assistant into the meeting.
5. If the meeting is private, it asks the host and waits to be let in.
6. It checks that it is in the right meeting and that the microphone and camera are off. If it cannot confirm this, it leaves.

**Rules that keep it safe:**

| Rule | Why |
|---|---|
| Every meeting gets its own new browser | Accounts never mix, and closing it deletes everything inside |
| No real microphone, camera or sound | The assistant cannot be heard or seen on video |
| The page can only stay on the Bridge website | The token is not taken to another website |
| Only a few browsers run at the same time | Each one needs a lot of server memory |

## 6. During the meeting

The worker reads the Bridge page every 2 seconds and reacts:

| What it sees | What it does |
|---|---|
| Everything is fine | Stays |
| The host has not let it in yet | Waits, at most until the planned end |
| The host refuses or removes it | Leaves and does **not** come back. A person decided this. |
| The page is unclear for 10 seconds | Counts it as a lost connection: closes the browser and tries again after 30 seconds |
| The second try is also needed | Waits 60 seconds and tries one last time. Then it gives up and tells you. |
| Somebody says your name | Leaves, emails you and comes back after the time you chose (2 minutes unless you change it). This happens every time |
| You click "Leave now" in Shadow | Leaves within about 2 seconds |
| The planned end is reached (10:30) | Leaves, even if other people are still talking |

## 7. After the meeting

1. The browser is closed.
2. Shadow saves the result: completed, failed or skipped, with the reason and how long the assistant was connected.
3. The news goes from the worker, through Redis, to the API and then to your screen. You do not need to refresh the page.
4. The plan is ready for tomorrow's standup.

## 8. What if something breaks?

| What stops | What happens |
|---|---|
| Your laptop or browser | Nothing changes. Shadow does not need it. |
| The API | You cannot open the app, but the worker still goes to the meetings. |
| The worker | You can still make plans, but nobody joins. If it stops during a meeting, it goes back in after it restarts, if the meeting is still on. |
| Redis | No new meeting starts until it is back. Your plans are safe, because they are not kept in Redis. An assistant that is already in a meeting still leaves on time. |

## 9. What Shadow does not do yet

- **It does not listen, record or write summaries of real meetings.** The assistant is only present. The demo version shows sample summaries, not real ones.
- **It does not speak or answer** for you.
- **It needs a computer that is always on.** "Your laptop can be closed" is true only when Shadow runs on a server, not on that laptop. The files for this are ready, but the server is not set up yet.
- **It can be in only one meeting at a time for each user.**
- **It cannot always tell why a meeting ended.** If the host ends the meeting early, the result can say "Removed by host".

## 10. Explain it in one minute

> "Shadow attends Bridge meetings for you. First you give it a token, which is like an entry card. Shadow tests it by really signing in to Bridge in a hidden browser, and then it locks the token away.
>
> Then you plan your meeting. A background program, the worker, checks every 15 seconds what is coming up. Redis works as the alarm clock and wakes it at the exact second.
>
> The worker then opens a hidden browser on the server, signs in with your token and opens the meeting link, with the microphone and camera off. It checks the page every 2 seconds. If the connection drops, it tries to come back. At the planned end it leaves, and you see the result in the app."

**Questions people often ask**

| Question | Short answer |
|---|---|
| Does my laptop need to be on? | No, as long as Shadow runs on a server. |
| Does it need my password? | No, only a token. |
| Can other people see it? | Yes, it is in the participant list like everyone else. |
| Can it hear or record us? | It does not record or read what people say. |
| Is Redis the place where plans are saved? | No. Redis only holds alarms and messages for a short time. |
| What if I change the time? | The worker reads the newest plan every time, so it follows the change. |
