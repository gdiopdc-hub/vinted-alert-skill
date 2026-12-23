# Un bot d'alertes Vinted, monté par Claude (partie 1 sur 5)

[English version](README.md)

Un skill pour Claude Code qui monte avec toi un petit bot d'alertes Vinted, et le fait tourner sur de **fausses annonces**. Cette partie ne contacte rien de réel : tu vois comment ça marche avant d'aller plus loin.

Je ne code pas : tout a été fait avec Claude Code.

## Essayer

Il te faut Claude Code et [Node.js](https://nodejs.org) version 24 ou plus.

1. Sur la [page du projet](https://github.com/gdiopdc-hub/vinted-alert-skill), clique sur **Code > Download ZIP**.
2. Dans Claude Code, ouvre un nouveau dossier et écris :
   > Décompresse le fichier vinted-alert-skill de mon dossier Téléchargements et installe son dossier vinted-bot-architect comme skill personnel. Dis-moi quand c'est installé.
3. Ouvre une nouvelle conversation dans le même dossier et écris :
   > Utilise le skill vinted-bot-architect. Construis-moi un bot Vinted pour : jeans Levi's 501, W32 L32, 30 € maximum.

À la fin, les tests doivent afficher `fail 0`, puis une démo envoie une alerte seulement pour les bonnes annonces.

## Les 4 autres parties

Elles lisent le vrai Vinted, envoient les alertes sur ton Discord, font tourner le bot en continu et font sonner ton téléphone pour les meilleures affaires. Le bot n'achète jamais rien. Elles sont gratuites pour ceux qui les testent maintenant, et coûteront 10 € ensuite.

## À lire avant

- Ce projet n'est pas lié à Vinted.
- Vinted n'autorise pas ce genre d'outil et a déjà bloqué une ancienne version. L'utiliser peut faire limiter ou bannir ton compte. C'est à tes risques.
- Le bot tourne sur ton ordinateur et ne demande jamais tes identifiants Vinted. Les parties suivantes utilisent la clé d'un bot Discord, qui reste dans un fichier chez toi. Ne la donne à personne.

Tu peux utiliser cette partie pour toi. Merci de ne pas la revendre.
