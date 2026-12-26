// demo-data.js — DEMO products for frontend testing only.
// In Phase 2 this file is replaced by an API call to MySQL.
const DEMO_CATEGORIES = ["Casual Shirts","Formal Shirts","T-Shirts","Polo T-Shirts","Jeans","Trousers","Ethnic Wear","Traditional Wear","Jackets","Hoodies","Shorts","Other Men's Fashion"];
// tags: new | best | trend | offer  (used to fill homepage sections)
const DEMO_PRODUCTS = [
 {id:1,sku:"DEMO-CS-001",name:"Linen Casual Shirt",cat:"Casual Shirts",price:1299,mrp:1799,color:"#C9B79C",tags:["new","trend"],stock:14,rating:4.5},
 {id:2,sku:"DEMO-FS-002",name:"Oxford Formal Shirt",cat:"Formal Shirts",price:1499,mrp:1999,color:"#B8B2A6",tags:["best"],stock:3,rating:4.7},
 {id:3,sku:"DEMO-TS-003",name:"Heavy Cotton Tee",cat:"T-Shirts",price:699,mrp:899,color:"#8A817A",tags:["best","offer"],stock:30,rating:4.3},
 {id:4,sku:"DEMO-PL-004",name:"Pique Polo",cat:"Polo T-Shirts",price:999,mrp:1399,color:"#5B5149",tags:["trend","new"],stock:9,rating:4.4},
 {id:5,sku:"DEMO-JN-005",name:"Straight Fit Jeans",cat:"Jeans",price:1899,mrp:2499,color:"#4A5560",tags:["best"],stock:0,rating:4.6},
 {id:6,sku:"DEMO-TR-006",name:"Pleated Trousers",cat:"Trousers",price:1699,mrp:2199,color:"#A99B88",tags:["offer","new"],stock:12,rating:4.2},
 {id:7,sku:"DEMO-ET-007",name:"Cotton Kurta Set",cat:"Ethnic Wear",price:2299,mrp:2999,color:"#D8CDB4",tags:["trend"],stock:7,rating:4.8},
 {id:8,sku:"DEMO-JK-008",name:"Waxed Field Jacket",cat:"Jackets",price:3499,mrp:4499,color:"#6B5344",tags:["new","offer"],stock:5,rating:4.5}
];
