
require("dotenv").config();

const { connectDB, getDB } = require("./config/db");

const pizzas = [
  {
    name: "Margherita Classic",
    category: "Classic",
    price: 450,
    rating: 4.8,
    image: "https://images.unsplash.com/photo-1579751626657-72bc17010498?w=700",
    description: "Fresh mozzarella, tomato sauce and basil.",
    status: "Approved",
  },
  {
    name: "Pepperoni Pizza",
    category: "Classic",
    price: 550,
    rating: 4.9,
    image: "https://images.unsplash.com/photo-1628840042765-356cda07504e?w=700",
    description: "Delicious pepperoni with mozzarella cheese.",
    status: "Approved",
  },
  {
    name: "BBQ Chicken Pizza",
    category: "Chicken",
    price: 650,
    rating: 4.7,
    image: "https://images.unsplash.com/photo-1565299624946-b28f40a0ae38?w=700",
    description: "Smoky BBQ chicken with fresh vegetables.",
    status: "Approved",
  },
  {
    name: "Cheese Lovers",
    category: "Cheese",
    price: 600,
    rating: 4.8,
    image: "https://images.unsplash.com/photo-1513104890138-7c749659a591?w=700",
    description: "A delicious combination of four cheeses.",
    status: "Approved",
  },
  {
    name: "Veggie Supreme",
    category: "Vegetarian",
    price: 500,
    rating: 4.6,
    image: "https://images.unsplash.com/photo-1571407970349-bc81e7e96d47?w=700",
    description: "Fresh vegetables, olives and mozzarella.",
    status: "Approved",
  },
  {
    name: "Chicken Tikka Pizza",
    category: "Chicken",
    price: 700,
    rating: 4.9,
    image: "https://images.unsplash.com/photo-1579751626657-72bc17010498?w=700",
    description: "Spicy chicken tikka with special sauce.",
    status: "Approved",
  },
];

async function seedMenu() {
  try {
    await connectDB();

    const db = getDB();
    const collection = db.collection("menuItems");

    for (const pizza of pizzas) {
      await collection.updateOne(
        { name: pizza.name },
        {
          $set: {
            ...pizza,
            updatedAt: new Date(),
          },
          $setOnInsert: {
            createdAt: new Date(),
          },
        },
        { upsert: true }
      );
    }

    console.log("Successfully added 6 Pizza Menu Items!");
    process.exit(0);
  } catch (error) {
    console.error("Menu seeding failed:", error);
    process.exit(1);
  }
}

seedMenu();
