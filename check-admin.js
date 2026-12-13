
require("dotenv").config();

const { MongoClient } = require("mongodb");
const readline = require("readline/promises");

async function main() {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const email = (
    await rl.question("Enter your Admin email: ")
  ).trim().toLowerCase();

  rl.close();

  const client = new MongoClient(process.env.MONGODB_URI);

  try {
    await client.connect();

    const db = client.db(process.env.DB_NAME || "pizzahub");

    console.log("Database:", db.databaseName);

    const collections = await db.listCollections().toArray();

    console.log(
      "Collections:",
      collections.map((c) => c.name)
    );

    const user = await db.collection("user").findOne({
      email,
    });

    if (!user) {
      console.log("ADMIN ACCOUNT NOT FOUND IN user COLLECTION");
      return;
    }

    console.log("ADMIN ACCOUNT FOUND");
    console.log({
      id: user.id || null,
      mongoId: user._id?.toString() || null,
      email: user.email,
      role: user.role,
      isBlocked: user.isBlocked,
    });
  } catch (error) {
    console.error("ERROR:", error.message);
  } finally {
    await client.close();
  }
}

main();
