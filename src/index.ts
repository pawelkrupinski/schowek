import { createApp } from "./server";
import { SecretStore } from "./store";

const port = Number(process.env.PORT ?? 8080);
const app = createApp(new SecretStore());

app.listen(port, "0.0.0.0", () => {
  console.log(`schowek listening on :${port}`);
});
