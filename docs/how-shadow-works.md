# How Shadow works

Shadow sends an assistant to your Bridge meetings. You plan a meeting once. At the right time, Shadow opens a browser on a server, enters the meeting for you with the microphone and camera off, and leaves at the end. While it is there, it listens for your name and writes down what is said. Afterwards it can give you a short summary. Your own laptop can be closed.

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
                              listens and writes down the text <------ sound of the meeting

 6.                 10:12     hears your name and leaves ------------> assistant is gone
    You get an email <------- "Somebody said your name"
                    10:14     comes back ----------------------------> enters again

 7.                 10:30     leaves and closes the browser ---------> assistant is gone

 8. See the result <--------- "Call completed", the full text
                              and the AI summary
```

## 2. Who does what

Shadow has three parts that run all the time. Think of a small office:

| Part | In the office | Its job |
|---|---|---|
| **API** | The reception desk | Talks to you. Takes your token and your plans, and shows you the results. |
| **Redis** | The alarm clock and the message tray | Holds short tasks until their exact time, then hands them to the worker. Also carries news back to your screen. |
| **Worker** | The person who goes to the meeting | Works in the background. Opens the browser, enters, watches, listens and leaves. It also gets the summary written. |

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
| No real microphone or camera | The assistant cannot be heard or seen on video. It can only listen |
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
| Somebody says your name | Leaves, emails you and comes back after the time you chose (1 minute unless you change it). This happens every time. See section 7 |
| You click "Leave now" in Shadow | Leaves within about 2 seconds |
| The planned end is reached (10:30) | Leaves, even if other people are still talking |

## 7. How it listens

The worker gets a copy of the meeting sound from the hidden browser. Two small programs on the server use it. They are called **speech models**, and each has one job:

```
                            +--> model 1: "Was that your name?" --> leave, email you, come back
 sound of the meeting ------+
                            +--> model 2: "What was said?" ------> full text on the call page
```

**When somebody says your name:**

```
 10:12:00   model 1 hears "Priyanshu"
            Shadow leaves the meeting and tells you in the app and by email
            you open the link in the email: you are signed in and see the call

 10:14:00   Shadow comes back by itself. If you clicked "Leave now", it stays out.
```

- **You choose the names** in Settings, up to five. Add another spelling if Shadow misses your name.
- **You choose the time** in "Join again after" when you plan the meeting. If the meeting ends first, Shadow does not come back.
- **You can see why it left.** The call page shows which name matched and how it was heard.
- **Keep the email to yourself.** For 24 hours, anyone with its link can open your account.

**The full text** appears on the call page while the meeting runs. It can be English, Hindi or both. It shows who is speaking, with the name from Bridge; if several people share one microphone, they appear as one person. It is written by a computer, so words can be wrong, and nothing is written while Shadow is away.

**What is kept?** Only the text. The sound is never saved and never leaves the server. If you delete a call, its text is deleted too.

## 8. After the meeting

1. The browser is closed.
2. Shadow saves the result: completed, failed or skipped, with the reason and how long the assistant was connected.
3. The news goes from the worker, through Redis, to the API and then to your screen. You do not need to refresh the page. You also get an email if you asked for it.
4. The summary is written (see below). "Generate AI summary" is on for every new plan, unless you switch it off or the server has no Groq key.
5. The plan is ready for tomorrow's standup.

**How the summary is made:**

```
 full text of the call --> Groq (an AI service on the internet) --> summary on your screen
```

- The summary has an overview, every topic in detail, what each person said, the decisions, the tasks and what was said about you. It is in English, also when the meeting was in Hindi.
- Groq gets the text with the names of the people who spoke, and the names from your Settings. It does not get the sound, your email address, the meeting name or the link, unless somebody says them in the meeting.
- Groq allows only a certain amount of text per minute. A long text is sent in parts, so a meeting of one hour takes about 6 to 10 minutes. A longer meeting gets a longer summary.
- **You do not want a summary?** Switch off "Generate AI summary" when you plan the meeting. Then the text does not go to Groq.
- **The summary was off, but you need it?** Open the call and click **Create summary**. Shadow uses the saved text.
- There is no summary if almost nothing was said (fewer than 20 words), and none by itself if the call was shorter than a minute.

## 9. What if something breaks?

| What stops | What happens |
|---|---|
| Your laptop or browser | Nothing changes. Shadow does not need it. |
| The API | You cannot open the app, but the worker still goes to the meetings. |
| The worker | You can still make plans, but nobody joins. If it stops during a meeting, it goes back in after it restarts, if the meeting is still on. |
| The whole server | Nobody joins. If it is back within 5 minutes after the start, Shadow joins late. So start the server well before a meeting, and let it run for some time afterwards, so the summary can be finished. |
| Groq, or its limit is reached | The call and its text are safe. Only the summary fails, and you can click **Try again** later. |
| Redis | No new meeting starts until it is back. Your plans are safe, because they are not kept in Redis. An assistant that is already in a meeting still leaves on time. |

## 10. What Shadow does not do yet

- **It understands only English and Hindi.** Other languages are written wrong. Very short sentences and a fast mix of both languages can also be wrong.
- **It listens for your name in English.** Add a second spelling if it misses your name in a Hindi sentence.
- **It does not speak or answer** for you.
- **It needs a server that is on during your meetings.** "Your laptop can be closed" is true only when Shadow runs on a server, not on that laptop. The server may be off between meetings, but it must run when one starts.
- **It can be in only one meeting at a time for each user.**
- **It cannot always tell why a meeting ended.** If the host ends the meeting early, the result can say "Removed by host".

**Before you use it in real meetings:** the people in the meeting must know that a computer listens and writes down what they say with their names, and that the text goes to Groq if the summary is on. Ask your company if this is allowed.

## 11. Explain it in one minute

> "Shadow attends Bridge meetings for you. First you give it a token, which is like an entry card. Shadow tests it by really signing in to Bridge in a hidden browser, and then it locks the token away.
>
> Then you plan your meeting. A background program, the worker, checks every 15 seconds what is coming up. Redis works as the alarm clock and wakes it at the exact second.
>
> The worker then opens a hidden browser on the server, signs in with your token and opens the meeting link, with the microphone and camera off. It checks the page every 2 seconds. If the connection drops, it tries to come back.
>
> It also listens. If somebody says your name, it leaves, emails you and comes back a little later. Everything that is said becomes text on the call page. At the planned end it leaves, and an AI service can turn the text into a short summary."

**Questions people often ask**

| Question | Short answer |
|---|---|
| Does my laptop need to be on? | No, as long as Shadow runs on a server. |
| Does it need my password? | No, only a token. |
| Can other people see it? | Yes, it is in the participant list like everyone else. |
| Can it hear or record us? | It hears the meeting and saves what is said as text. It never saves the sound. |
| Does our text leave the server? | Only if "Generate AI summary" is on, or somebody clicks "Create summary". Then the text goes to Groq. |
| Why did it leave the meeting? | Open the call. It shows the reason and, if it heard a name, which one. |
| Is Redis the place where plans are saved? | No. Redis only holds alarms and messages for a short time. |
| What if I change the time? | The worker reads the newest plan every time, so it follows the change. |
