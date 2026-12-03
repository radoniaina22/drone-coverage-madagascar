# Drone Coverage Madagascar

Application de visualisation des CSB couverts par un ou plusieurs drone ports, chacun avec son rayon de livraison à vol d'oiseau.

## Démarrage

Dans ce dossier, lancer un serveur HTTP local, par exemple :

```powershell
python -m http.server 8000 --bind 127.0.0.1
```

Ouvrir http://localhost:8000. Une connexion Internet est nécessaire pour charger Leaflet, les polices et les fonds de carte. Les données des établissements et les limites sont disponibles localement.

Utiliser le sélecteur en haut à droite pour choisir le fond **Nuit** (par défaut), **Plan** ou **Satellite**.

**Drone ports.** Chaque clic sur la carte ajoute un drone port (8 au maximum), de même que **Ajouter un drone port ici** dans la fiche d'un CSB. Chaque port a son numéro, sa couleur et son propre rayon (1 à 300 km). Glisser un port sur la carte le déplace ; cliquer dessus, ou sur sa carte dans l'onglet **Zone**, le sélectionne. Le rayon réglé avec le curseur, le champ numérique ou les rayons prédéfinis (10 à 200 km) s'applique au port sélectionné — ou au prochain port lorsqu'aucun n'existe — et **Appliquer ce rayon à tous les ports** l'étend à tous. Dans la liste des ports, le nom est modifiable ; chaque carte indique le nombre de CSB dans le rayon et les CSB couverts uniquement par ce port, avec des boutons pour centrer la carte sur le port ou le supprimer. **Cadrer les ports** ajuste la vue sur tous les cercles et **Tout effacer** supprime tous les ports. Un CSB est couvert s'il est dans le rayon d'au moins un port ; il est alors desservi par le port le plus proche parmi ceux qui l'atteignent, et ses distances sont mesurées depuis ce port. Le nombre de CSB dans le rayon de plusieurs ports est indiqué.

**Districts : noms et exclusions.** Les districts contenant au moins un CSB dans un rayon sont nommés sur la carte, avec leur nombre de CSB couverts. L'étiquette est placée au point le plus intérieur du district (pré-calculé par `scripts/prepare-data.mjs`) ; lorsque des étiquettes se chevauchent, celles des plus petits districts sont masquées et réapparaissent en zoomant. La case **Noms des districts** de la légende les masque ou les affiche. Cliquer sur le nom d'un district (ou sur **Exclure** dans la liste des établissements, ou dans la fiche d'un CSB) l'exclut de l'étude : ses CSB ne sont plus comptés comme couverts, même s'ils sont dans un rayon, et apparaissent en gris dans un district assombri au contour pointillé. Les districts exclus sont listés dans l'onglet **Zone** et en bas de la liste des établissements, avec le nombre de CSB retirés ; un clic sur la pastille, le bouton **Réintégrer** ou à nouveau sur l'étiquette les réintègre. Les exclusions sont conservées lorsque les ports changent, et effacées par **Tout effacer**. Elles figurent dans le rapport et dans l'export Excel (feuille **Districts exclus**). Les CSB hors de tout district connu ne peuvent pas être exclus.

La fiche du CSB affiche son district, sa région et, lorsqu'au moins un port est placé, son état de couverture, le port desservant (ou le port le plus proche s'il est hors zone) et la distance à vol d'oiseau ; les distances routières calculées y apparaissent aussi pour les CSB couverts. Les indicateurs du panneau résument la couverture cumulée (dont la part des CSB couverts). L'onglet **Établissements** liste les CSB couverts par région et district, avec un filtre ; cliquer sur un CSB centre la carte sur lui et ouvre sa fiche. L'onglet **Trajets** regroupe l'accessibilité routière. La touche `/` place le curseur dans la recherche. Sur mobile, le panneau devient une feuille glissante en bas de l'écran (faire glisser ou toucher la poignée pour l'agrandir). Les catégories non déterminées restent visibles dans la liste mais ne sont pas comptées comme districts ou régions connus. Les régions et districts contenant au moins un CSB couvert sont colorés en entier : cela ne signifie pas que tout leur territoire est dans les rayons.

**Enregistrer et rouvrir une étude.** Donner un nom à l'étude en haut de l'onglet **Zone**, puis cliquer sur **Enregistrer** (en haut à droite, ou Ctrl+S) : un fichier `etude_<nom>_<date>.json` est téléchargé. Il contient les drone ports (numéro, nom, position, rayon), les districts exclus, le fond de carte, l'affichage des noms, le cadrage de la carte et un résumé des résultats. Pour revoir l'étude plus tard, ou sur un autre poste, cliquer sur **Ouvrir** (ou Ctrl+O) et choisir le fichier, ou le glisser-déposer sur la carte : l'étude est restaurée à l'identique et la couverture recalculée. Le fichier est validé avant ouverture ; un avertissement s'affiche si les données des CSB ou des limites ont changé depuis l'enregistrement, ou si le nombre de CSB couverts diffère. Une confirmation est demandée avant de remplacer une étude modifiée et non enregistrée, et le navigateur prévient si l'on quitte la page avec des modifications non enregistrées (point orange sur **Enregistrer**). Les trajets routiers ne sont pas enregistrés : relancer le calcul après ouverture. Le fichier ne contient que les paramètres de l'étude ; les coordonnées des CSB restent dans les données de l'application.

Dans l'onglet **Établissements**, le bouton **Excel** télécharge un classeur `.xlsx` de tous les CSB couverts (le filtre de la liste n'est pas appliqué) : feuille des établissements (région, district, coordonnées, port desservant, distance à ce port, nombre de ports couvrant et, si le calcul a été fait, distance routière, statut et chef-lieu de départ), feuille des drone ports (position, rayon, CSB dans le rayon, desservis et couverts uniquement par ce port), synthèses par district et par région, et paramètres de l'étude. Le fichier est produit localement dans le navigateur, sans service externe.

Le bouton **Rapport** (en haut à droite, actif dès qu'un drone port est placé) imprime un rapport d'étude au format A4 : paramètres, synthèse, tableau des drone ports, cartes vectorielles nationale et des zones de couverture, répartition par région, accessibilité routière si elle a été calculée, liste détaillée des CSB couverts, méthodologie et limites. Choisir « Enregistrer au format PDF » dans la fenêtre d'impression pour obtenir un fichier. Le même rapport est produit avec Ctrl+P.

La recherche sur la carte localise des lieux à Madagascar : saisir un nom, lancer la recherche et choisir un résultat pour y déplacer la carte. Cela ne modifie pas les drone ports. Les termes saisis sont envoyés au service public [Photon](https://github.com/komoot/photon#demo-server) ; ne pas y saisir de données sensibles. Le service de démonstration ne garantit pas sa disponibilité et peut limiter les utilisations intensives.

Dans l'onglet **Trajets**, cliquer sur **Afficher les trajets routiers** pour les CSB couverts. Les distances sont précalculées une fois pour tous les CSB (voir ci-dessous) : aucun moteur routier n'est nécessaire pour consulter l'application, y compris en ligne. L'origine est le chef-lieu du district de chaque CSB, à partir du fichier fourni par l'utilisateur. La synthèse compte les trajets calculés, les origines manquantes, les points non raccordés et les trajets introuvables. La distance de chaque trajet apparaît dans la liste des CSB ; la moyenne ne porte que sur les trajets calculés. Les durées ne sont pas affichées faute de données fiables sur les conditions de terrain. Modifier la zone efface les résultats affichés.

## Données et limites

- `data/etablissements.geojson` est le fichier fourni. Les établissements dont le nom commence par CSB1 ou CSB2 sont inclus ; les deux établissements FSP en sont exclus.
- Les noms de régions et districts sont déduits indépendamment des coordonnées par intersection avec `data/regions-fournies.geojson` (23 régions) et `data/districts-fournis.geojson` (114 districts), fournis par l'utilisateur. Leur date et leur précision ne sont pas documentées. Avec les CSB actuels, 10 ne se trouvent dans aucun district et 3 dans aucune région de ces fichiers. Les erreurs de limites ou de coordonnées peuvent entraîner des attributions inexactes ou absentes.
- Les anciennes limites geoBoundaries restent dans `data/regions.geojson` (OpenStreetMap/Wambacher, 2017, [ODbL](https://www.openstreetmap.org/copyright)) et `data/districts.geojson` (BNGRC/OCHA ROSA, 2020, [CC BY 3.0 IGO](https://creativecommons.org/licenses/by/3.0/igo/)) ; elles ne servent plus au classement ni à la coloration. Sources : [ADM1](https://www.geoboundaries.org/api/current/gbOpen/MDG/ADM1/) et [ADM2](https://www.geoboundaries.org/api/current/gbOpen/MDG/ADM2/).
- La distance est calculée selon la formule de Haversine, à vol d'oiseau. Elle ne constitue pas un itinéraire ni une validation opérationnelle : relief, météo, autonomie réelle, réglementation et zones interdites ne sont pas pris en compte.
- Fonds de carte : fond Nuit Esri World Dark Gray Canvas (Esri, HERE, Garmin, contributeurs OpenStreetMap et communauté SIG) ; plan © OpenStreetMap ; vue satellite World Imagery (Esri, Vantor, Earthstar Geographics et communauté SIG), avec libellés Esri, HERE, Garmin, contributeurs OpenStreetMap et communauté SIG.

### Données préparées pour le démarrage

Au démarrage, l'application ne charge que `data/app/csb.json` (environ 100 Ko) : les CSB retenus avec leur région et leur district, pré-calculés sur les limites fournies en pleine résolution. Les contours simplifiés `data/app/regions.geojson` et `data/app/districts.geojson` (tolérance d'environ 110 m) sont chargés ensuite en arrière-plan et servent uniquement à colorer les zones concernées. Les trajets précalculés `data/app/routes.json` (environ 25 Ko) ne sont chargés qu'au premier affichage des trajets.

Après toute modification de `data/etablissements.geojson`, `data/regions-fournies.geojson` ou `data/districts-fournis.geojson`, régénérer ces fichiers :

```powershell
node scripts\prepare-data.mjs
```

Le test `tests\data.test.mjs` échoue si les fichiers préparés ne correspondent plus aux sources.

## Accessibilité routière

Le fichier `data/chefs-lieux-districts-fournis.geojson` contient 120 points fournis par l'utilisateur. Les coordonnées sont reprises depuis la géométrie des points ; leur provenance et leur validation officielle ne sont pas documentées dans le fichier. L'application rapproche les noms des districts après normalisation des accents et de la ponctuation, avec des correspondances explicites pour certaines variantes (par exemple Toliara/Toliary et Sud/Atsimo). Elle associe ainsi 113 des 114 districts des limites fournies.

Le district cartographique Antananarivo Renivohitra regroupe les six unités Antananarivo I à VI du fichier des chefs-lieux : aucun point unique ne peut lui être attribué sans hypothèse supplémentaire, et les CSB concernés sont signalés sans origine. Onze des points associés sont hors de leur polygone de district, notamment des centres communs aux districts I et II. Ils sont utilisés tels que fournis mais signalés dans la synthèse et la liste ; les coordonnées, le découpage ou leur correspondance doivent être vérifiés. Les CSB hors de tout district restent également sans origine. Le fichier historique `data/chefs-lieux-candidats.csv` est conservé mais n'est plus utilisé dans les calculs.

Le réseau [Geofabrik](https://download.geofabrik.de/africa/madagascar.html) est préparé pour [OSRM](https://project-osrm.org/) avec le profil voiture. Les [exports routiers HOTOSM](https://data.humdata.org/dataset/hotosm_mdg_roads) offrent aussi des données SIG. La couverture, le type et l'état des routes restent incomplets ; une route cartographiée n'est pas une garantie de praticabilité. Les distances correspondent aux trajets les plus rapides selon le profil, pas nécessairement aux plus courts. Les vitesses ne sont pas calibrées localement. Un trajet introuvable ne prouve pas une impossibilité d'accès. Les points sont rattachés au réseau à 1 km au maximum ; les portions entre chaque point et le réseau ne sont pas incluses dans les distances. Aucune distance à vol d'oiseau ne remplace un trajet manquant.

### Précalcul des trajets

Le trajet ne dépend que du CSB et du chef-lieu de son district, pas des drone ports : toutes les distances sont donc calculées une seule fois avec le moteur OSRM local, puis enregistrées dans `data/app/routes.json` (une entrée par CSB de `data/app/csb.json`, dans le même ordre). La vérification des chefs-lieux hors de leur district utilise les limites fournies en pleine résolution. Les coordonnées des CSB ne sont transmises qu'au moteur local.

Après `node scriptsprepare-data.mjs`, après une modification du fichier des chefs-lieux ou après une reconstruction du réseau OSRM, démarrer le moteur local (ci-dessous) puis exécuter :

```powershell
node scriptsprepare-routes.mjs
```

Le calcul dure environ 1 min 30. Le test `testsdata.test.mjs` échoue si `data/app/routes.json` ne correspond plus à ses sources. Si l'extrait OpenStreetMap change, mettre à jour sa date dans la constante `NETWORK` du script.

### Démarrer le moteur local

Docker Desktop doit être démarré. Depuis ce dossier PowerShell, exécuter :

```powershell
$dataDir = (Resolve-Path 'data\osrm').Path
docker run --rm --name drone-coverage-osrm -p 127.0.0.1:5000:5000 -v "${dataDir}:/data" ghcr.io/project-osrm/osrm-backend:v5.27.1 osrm-routed --algorithm mld /data/madagascar.osrm
```

Laisser cette fenêtre ouverte, en plus de celle du serveur HTTP de l'application. Le port OSRM est limité à la machine locale ; les coordonnées des CSB sont transmises uniquement à ce moteur local et peuvent figurer dans ses journaux Docker locaux. Pour arrêter le moteur, utiliser `docker stop drone-coverage-osrm`.

Si les fichiers routiers préparés sont absents, télécharger [l'extrait PBF du 1er décembre 2026](https://download.geofabrik.de/africa/madagascar/madagascar-261201.osm.pbf) dans `data\osrm\madagascar.osm.pbf`, puis exécuter une seule fois les commandes suivantes. La préparation nécessite plusieurs gigaoctets d'espace et de mémoire et peut prendre du temps :

```powershell
$dataDir = (Resolve-Path 'data\osrm').Path
docker run --rm -v "${dataDir}:/data" ghcr.io/project-osrm/osrm-backend:v5.27.1 osrm-extract -p /opt/car.lua /data/madagascar.osm.pbf
docker run --rm -v "${dataDir}:/data" ghcr.io/project-osrm/osrm-backend:v5.27.1 osrm-partition /data/madagascar.osrm
docker run --rm -v "${dataDir}:/data" ghcr.io/project-osrm/osrm-backend:v5.27.1 osrm-customize /data/madagascar.osrm
```

Vérifier que chaque commande se termine sans erreur avant de lancer la suivante. Ne pas transmettre les coordonnées des CSB à un service tiers sans autorisation.

## Vérification

```powershell
node --test
```

Depuis la racine du projet, cette commande (Node 22 ou plus récent) exécute tous les fichiers `tests\*.test.mjs`.

## Auteur

© 2026 Radoniaina Ratovondriaka. Tous droits réservés.
