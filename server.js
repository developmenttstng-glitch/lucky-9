const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));

let deck = [];
let players = {}; 
let hostHand = [];
let discardPile = [];
let sessionNet = 0;

function createDoubleDeck() {
    const suits = ['♠', '♣', '♥', '♦'];
    const values = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
    let newDeck = [];
    for (let i = 0; i < 2; i++) {
        for (let s of suits) {
            for (let v of values) {
                newDeck.push({ val: v, suit: s, color: (s === '♥' || s === '♦') ? 'red' : 'black' });
            }
        }
    }
    discardPile = [];
    return newDeck.sort(() => Math.random() - 0.5);
}

deck = createDoubleDeck();

function calculateScore(hand) {
    if (!hand || hand.length === 0) return 0;
    let total = 0;
    hand.forEach(card => {
        let v = (['10', 'J', 'Q', 'K'].includes(card.val)) ? 0 : (card.val === 'A' ? 1 : parseInt(card.val));
        total += v;
    });
    return total % 10;
}

io.on('connection', (socket) => {
    // REFRESH PROTECTION
    socket.on('restoreSession', (userId) => {
        if (players[userId]) {
            players[userId].socketId = socket.id; 
            socket.emit('sessionRestored', players[userId]);
            io.emit('updatePlayerList', { players, hostHand, cardsLeft: deck.length, discarded: discardPile.length, revealed: false, sessionNet });
        }
    });

    socket.on('joinGame', (data) => {
        const { userId, name } = data;
        players[userId] = { id: userId, socketId: socket.id, name, hand: [], score: 0, bet: 0, status: 'Connected' };
        io.emit('updatePlayerList', { players, hostHand, cardsLeft: deck.length, discarded: discardPile.length, revealed: false, sessionNet });
    });

    socket.on('removePlayer', (userId) => {
        if (players[userId]) {
            const sid = players[userId].socketId;
            delete players[userId];
            io.to(sid).emit('kicked');
            io.emit('updatePlayerList', { players, hostHand, cardsLeft: deck.length, discarded: discardPile.length, revealed: false, sessionNet });
        }
    });

    socket.on('placeBet', (data) => {
        if (players[data.userId]) {
            players[data.userId].bet = parseInt(data.amount) || 0;
            io.emit('updatePlayerList', { players, hostHand, cardsLeft: deck.length, discarded: discardPile.length, revealed: false, sessionNet });
        }
    });

    socket.on('shuffleDeck', () => {
        deck = createDoubleDeck();
        sessionNet = 0; 
        io.emit('updatePlayerList', { players, hostHand, cardsLeft: deck.length, discarded: discardPile.length, revealed: false, sessionNet });
    });

    socket.on('startRound', () => {
        if (deck.length < 20) deck = createDoubleDeck();
        hostHand = [deck.pop(), deck.pop()];
        for (let id in players) {
            players[id].hand = [deck.pop(), deck.pop()];
            players[id].score = calculateScore(players[id].hand);
            players[id].bet = 0;
            // Server assigns status, but Host UI will hide it later
            players[id].status = (players[id].score === 9) ? 'NATURAL 9! ⭐' : 'Playing';
        }
        io.emit('roundStarted', { players, hostHand, cardsLeft: deck.length });
        io.emit('updatePlayerList', { players, hostHand, cardsLeft: deck.length, discarded: discardPile.length, revealed: false, sessionNet });
    });

    socket.on('requestCard', (userId) => {
        if (players[userId] && players[userId].hand.length < 3) {
            players[userId].hand.push(deck.pop());
            players[userId].score = calculateScore(players[userId].hand);
            players[userId].status = 'Received 3rd';
            io.emit('updatePlayerList', { players, hostHand, cardsLeft: deck.length, discarded: discardPile.length, revealed: false, sessionNet });
            io.to(players[userId].socketId).emit('receiveCard', players[userId].hand);
        }
    });

    socket.on('undoPlayerHit', (userId) => {
        if (players[userId] && players[userId].hand.length === 3) {
            discardPile.push(players[userId].hand.pop());
            players[userId].score = calculateScore(players[userId].hand);
            players[userId].status = 'Playing';
            io.emit('updatePlayerList', { players, hostHand, cardsLeft: deck.length, discarded: discardPile.length, revealed: false, sessionNet });
            io.to(players[userId].socketId).emit('syncHand', players[userId].hand);
        }
    });

    socket.on('hostRequestCard', () => {
        if (hostHand.length < 3) {
            hostHand.push(deck.pop());
            io.emit('updatePlayerList', { players, hostHand, cardsLeft: deck.length, discarded: discardPile.length, revealed: false, sessionNet });
        }
    });

    socket.on('undoHostHit', () => {
        if (hostHand.length === 3) {
            discardPile.push(hostHand.pop());
            io.emit('updatePlayerList', { players, hostHand, cardsLeft: deck.length, discarded: discardPile.length, revealed: false, sessionNet });
        }
    });

    socket.on('revealFinal', () => {
        // ENFORCEMENT: Block reveal if anyone has $0 bet
        let nonBetters = Object.values(players).filter(p => p.bet <= 0);
        if (nonBetters.length > 0) {
            let names = nonBetters.map(p => p.name).join(', ');
            return socket.emit('revealError', `NO BETS FROM: ${names}`);
        }

        const hScore = calculateScore(hostHand);
        for (let id in players) {
            if (players[id].score > hScore) sessionNet -= players[id].bet;
            else if (players[id].score < hScore) sessionNet += players[id].bet;
        }
        io.emit('showdown', { hostHand, hostScore: hScore, players });
        io.emit('updatePlayerList', { players, hostHand, cardsLeft: deck.length, revealed: true, hostScore: hScore, discarded: discardPile.length, sessionNet });
    });
});

server.listen(4500, '0.0.0.0', () => console.log('High Nine Server Active on Port 4500'));