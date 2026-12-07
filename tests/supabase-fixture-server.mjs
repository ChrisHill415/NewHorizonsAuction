import { createServer } from "node:http";

// Browser routes mock Auth and membership. Server-rendered catalog requests
// need their own local fixture because Playwright cannot intercept server fetch.
createServer((request, response) => {
  const path = new URL(request.url, "http://127.0.0.1:3101").pathname;
  response.setHeader("Content-Type", "application/json");
  response.setHeader("Cache-Control", "no-store");
  if (request.method === "GET" && path === "/rest/v1/items") {
    const id = new URL(request.url, "http://127.0.0.1:3101").searchParams.get('id');
    response.end(JSON.stringify(id === 'eq.d4444444-4444-4444-8444-444444444444' ? [{
      id: 'd4444444-4444-4444-8444-444444444444',
      title: 'Grooming Kit', description: 'A complete grooming kit.',
      retail_value: 100, minimum_bid: 40, bid_increment: 10,
      image_urls: [], donor_url: null, status: 'published',
    }] : []));
    return;
  }
  response.statusCode = 501;
  response.end(JSON.stringify({ message: "Unexpected unmocked test request" }));
}).listen(3101, "127.0.0.1");
