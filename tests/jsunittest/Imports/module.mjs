/* An ES module importing the files of the application (tests/jsunittest/Imports.js) */
import Card from "./card.nc";
import styles from "./theme.nss";
import data from "./data.json" with { type: "json" };

export { Card, styles, data };
