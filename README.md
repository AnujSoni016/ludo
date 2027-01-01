# Ludo

A classic four-colour Ludo game for the browser, on phones and laptops. Plain HTML, CSS and JavaScript, with no build step.

- **Vs computer:** you against 1 to 3 computer players.
- **Pass & play:** 2 to 4 people sharing one device.
- **Online:** 2 to 4 players, each on their own phone or laptop. The host creates a game and sends the link to up to 3 friends. Once they have joined, the host taps Start, and can fill any empty seats with computer players. Online games have a chat, with quick replies and an unread badge, and voice chat.

## Team game (4 players)

Any 4-player game (vs computer, pass & play or online) can be played in teams of two. Partners sit opposite each other: red with yellow, and green with blue.

- You never capture your partner. Partners can share a square.
- Once all your tokens are home, your rolls move your partner's tokens.
- A team wins when both partners have all their tokens home.

## Controls

| Action | Phone | Laptop |
| --- | --- | --- |
| Roll | Tap the dice | Click the dice or press Space |
| Move | Tap a glowing token | Click it, or press 1–4 |
| Pause | Pause button | P or Esc |
| Mute | Speaker button | M |
| Chat (online) | Chat button | C, Esc to close |
| Voice chat (online) | Mic button | V |

## Rules

- A token leaves the yard only on a 6.
- A 6, a capture or a token reaching the centre gives another roll.
- Three 6s in a row ends the turn.
- Landing on an opponent sends it back to its yard, except on star and start squares.
- You need the exact number to reach the centre.
- The first player to bring all 4 tokens to the centre wins.

Games save in the browser, so a refresh carries on where you left off.

## Files

- `index.html` is the page.
- `style.css` is the look.
- `engine.js` holds the rules. It has no browser code, so it can be tested in Node.
- `app.js` handles the board, animation, input, sound, saving and online sync.
- `peer-room.js` provides online rooms over [PeerJS](https://peerjs.com) (WebRTC). The PeerJS library loads from unpkg only when an online game starts.

## How online play works

The first device to open a game code claims a PeerJS id made from that code and becomes the hub. The other devices connect to it directly, peer to peer, and the hub relays each device's state to the others. If the hub leaves, another device takes over. Computer players in an online game are played by the host's device. Each device shares its copy of the game, with a move counter and the last few moves. Only the player whose turn it is can act. The other device replays those moves, so it sees the dice roll and each step. Chat messages travel the same way: each device shares its last few messages, and the other device adds them to its saved history. If a player refreshes or drops out, they reconnect and continue. To recover from lost messages, the hub resends everyone's latest state every few seconds. A device that hears nothing for 12 seconds reconnects, and so does one whose request to the PeerJS server gets no answer within 15 seconds.

Voice chat works like a call. Tap the mic to join, and you hear everyone else who has joined. The audio goes directly between the two devices over WebRTC, through PeerJS. Voice chat only works when the game is hosted somewhere like GitHub Pages. The Claude artifact page can't carry audio between devices, so the mic button is hidden there.

## Hosting on GitHub Pages

1. Create a repository and push these files to the `main` branch.
2. In the repository, go to **Settings → Pages**. Under **Build and deployment**, choose **Deploy from a branch**, then select `main` and `/ (root)`.
3. After about a minute, the game is live at `https://<your-username>.github.io/<repository>/`.
